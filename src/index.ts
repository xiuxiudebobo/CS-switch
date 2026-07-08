#!/usr/bin/env bun
// csswitch CLI entry point

import { loadConfig, getActiveProfile, upsertProfile, removeProfile, validateProfile, buildProfile } from "./config.ts";
import { getStatus, readByokEnv } from "./cscience.ts";
import { switchTo } from "./switcher.ts";
import { isProxyAlive, startProxy, stopProxy } from "./proxy-manager.ts";
import { startProxyServer } from "./proxy/server.ts";
import { startUiServer } from "./ui/server.ts";
import { detectModels } from "./detect.ts";
import type { Profile, Protocol } from "./types.ts";
import { DEFAULT_PORT, PROXY_PORT, UI_PORT } from "./types.ts";
import { execSync } from "node:child_process";

const HELP = `csswitch - cscience endpoint switcher + OpenAI protocol adapter

Usage:
  csswitch list                          List all profiles (marks active)
  csswitch use <name>                    Switch to a profile (writes byok.env + restarts daemon)
  csswitch use <name> --no-restart       Switch config without restarting the daemon
  csswitch show [name]                   Show profile details (default: active)
  csswitch status                        Show daemon + proxy + active profile status
  csswitch add [flags]                   Add a profile
  csswitch remove <name>                 Remove a profile
  csswitch edit <name>                   Open profile in $EDITOR
  csswitch import-cscience [name]        Import current ~/.claude-science/byok.env as a profile
  csswitch proxy start|stop|status       Control the translation proxy manually
  csswitch detect [name]                 Detect available models for a profile (or via flags)
  csswitch ui [--port N]                 Start the web dashboard
  csswitch __proxy                       (internal) run the translation proxy server

Add flags:
  --name <display>        Display name
  --protocol <anthropic|openai>   Upstream protocol (default: anthropic)
  --key <apikey>          API key / bearer token
  --url <baseurl>         Upstream base URL
  --models <list>         OPERON_MODELS value (id:Name,...)
  --port <n>              cscience daemon port (default: ${DEFAULT_PORT})
  --notes <text>          Free-form notes

Detect flags:
  --url <baseurl>         Upstream base URL (required if no profile name)
  --key <apikey>          API key (required if no profile name)
  --protocol <anthropic|openai>   Upstream protocol (default: openai)
  --save <name>           Save detected models into a profile (optional)
`;

function parseFlags(args: string[]): { values: Record<string, string>; positional: string[] } {
  const values: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        values[key] = next;
        i++;
      } else {
        values[key] = "true";
      }
    } else {
      positional.push(a);
    }
  }
  return { values, positional };
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "help";

  switch (cmd) {
    case "list":
      return cmdList();
    case "use":
      return cmdUse(args.slice(1));
    case "show":
      return cmdShow(args.slice(1));
    case "status":
      return cmdStatus();
    case "add":
      return cmdAdd(args.slice(1));
    case "remove":
    case "rm":
      return cmdRemove(args.slice(1));
    case "edit":
      return cmdEdit(args.slice(1));
    case "import-cscience":
      return cmdImportCscience(args.slice(1));
    case "proxy":
      return cmdProxy(args.slice(1));
    case "detect":
      return cmdDetect(args.slice(1));
    case "ui":
      return cmdUi(args.slice(1));
    case "__proxy":
      return startProxyServer();
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return;
    default:
      console.error(`unknown command: ${cmd}\n\n${HELP}`);
      process.exit(1);
  }
}

function cmdList() {
  const cfg = loadConfig();
  const keys = Object.keys(cfg.profiles);
  if (!keys.length) {
    console.log("(no profiles yet. use: csswitch add)");
    return;
  }
  console.log("Profiles:");
  for (const key of keys) {
    const p = cfg.profiles[key];
    const active = cfg.active === key ? " \u25b6 ACTIVE" : "";
    const proto = p.protocol === "openai" ? "openai+proxy" : "anthropic";
    const modelCount = p.models ? countModels(p.models) : 0;
    console.log(`  ${key.padEnd(20)} ${p.name}  [${proto}]  ${modelCount} models${active}`);
  }
  console.log("");
  console.log(`Active: ${cfg.active ?? "(none)"}`);
}

function countModels(modelsStr: string): number {
  if (modelsStr.startsWith("[")) {
    try { return JSON.parse(modelsStr).length; } catch { return 0; }
  }
  return modelsStr.split(",").filter((s) => s.trim()).length;
}

async function cmdUse(args: string[]) {
  const { values, positional } = parseFlags(args);
  const name = positional[0];
  if (!name) {
    console.error("usage: csswitch use <name> [--no-restart]");
    process.exit(1);
  }
  const cfg = loadConfig();
  if (!cfg.profiles[name]) {
    console.error(`no such profile: '${name}'. Available: ${Object.keys(cfg.profiles).join(", ")}`);
    process.exit(1);
  }
  const restart = values["no-restart"] !== "true";
  console.log(`Switching to '${name}' (${cfg.profiles[name].name})...`);
  const result = await switchTo(cfg, name, { restart });
  if (result.ok) {
    console.log(`\u2713 ${result.message}`);
    if (result.daemonRunning) {
      console.log(`  daemon: running on port ${result.port}  (http://localhost:${result.port})`);
    } else {
      console.log(`  daemon: not started (--no-restart or start failed)`);
    }
    if (result.usedProxy) {
      console.log(`  proxy:  running on port ${PROXY_PORT}  (OpenAI translation)`);
    }
  } else {
    console.error(`\u2717 ${result.message}`);
    process.exit(1);
  }
}

function cmdShow(args: string[]) {
  const cfg = loadConfig();
  const name = args[0] ?? cfg.active ?? undefined;
  if (!name) {
    console.log("No active profile. Use: csswitch use <name>");
    return;
  }
  const p = cfg.profiles[name];
  if (!p) {
    console.error(`no such profile: '${name}'`);
    process.exit(1);
  }
  console.log(`Profile: ${name} ${cfg.active === name ? "(ACTIVE)" : ""}`);
  console.log(`  name:     ${p.name}`);
  console.log(`  protocol: ${p.protocol}`);
  console.log(`  baseUrl:  ${p.baseUrl}`);
  console.log(`  apiKey:   ${maskKey(p.apiKey)}`);
  console.log(`  models:   ${p.models ?? "(none)"}`);
  console.log(`  port:     ${p.port ?? DEFAULT_PORT}`);
  if (p.notes) console.log(`  notes:    ${p.notes}`);
}

function maskKey(key: string): string {
  if (key.length <= 10) return "*".repeat(key.length);
  return key.slice(0, 5) + "..." + key.slice(-4);
}

async function cmdStatus() {
  const cfg = loadConfig();
  const active = getActiveProfile(cfg);
  const status = getStatus();
  const proxyAlive = await isProxyAlive();

  console.log("=== csswitch status ===");
  console.log(`Active profile: ${active ? `${active.key} (${active.profile.name})` : "(none)"}`);
  if (active) {
    console.log(`  protocol: ${active.profile.protocol}`);
    console.log(`  baseUrl:  ${active.profile.protocol === "openai" ? "via local proxy" : active.profile.baseUrl}`);
  }
  console.log("");
  console.log(`cscience daemon: ${status.running ? "RUNNING" : "stopped"}`);
  if (status.running) {
    console.log(`  pid:     ${status.pid}`);
    console.log(`  port:    ${status.port}`);
    console.log(`  version: ${status.version}`);
    console.log(`  url:     http://localhost:${status.port}`);
  }
  console.log("");
  console.log(`translation proxy: ${proxyAlive ? "RUNNING" : "stopped"} (port ${PROXY_PORT})`);
}

function cmdAdd(args: string[]) {
  const { values } = parseFlags(args);
  const cfg = loadConfig();
  const key = values.name ? slugify(values.name) : (values.key ? "profile" : undefined);
  if (!key) {
    console.error("usage: csswitch add --name <display> --key <apikey> --url <baseurl> [--protocol anthropic|openai] [--models ...] [--port N] [--notes ...]");
    process.exit(1);
  }
  const protocol: Protocol = (values.protocol as Protocol) ?? "anthropic";
  const profile = buildProfile({
    name: values.name,
    protocol,
    key: values.key,
    url: values.url,
    models: values.models,
    port: values.port ? parseInt(values.port, 10) : undefined,
    notes: values.notes,
  });
  try {
    validateProfile(profile);
  } catch (e) {
    console.error(`invalid profile: ${(e as Error).message}`);
    process.exit(1);
  }
  upsertProfile(cfg, key, profile);
  console.log(`\u2713 added profile '${key}': ${profile.name}`);
}

function cmdRemove(args: string[]) {
  const name = args[0];
  if (!name) {
    console.error("usage: csswitch remove <name>");
    process.exit(1);
  }
  const cfg = loadConfig();
  try {
    removeProfile(cfg, name);
    console.log(`\u2713 removed profile '${name}'`);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}

async function cmdEdit(args: string[]) {
  const name = args[0];
  if (!name) {
    console.error("usage: csswitch edit <name>");
    process.exit(1);
  }
  const cfg = loadConfig();
  if (!cfg.profiles[name]) {
    console.error(`no such profile: '${name}'`);
    process.exit(1);
  }
  const editor = process.env.EDITOR ?? "vim";
  const tmp = `/tmp/csswitch-${name}.json`;
  const p = cfg.profiles[name];
  await Bun.write(tmp, JSON.stringify(p, null, 2) + "\n");
  try {
    execSync(`${editor} ${tmp}`, { stdio: "inherit" });
    const edited = JSON.parse(await Bun.file(tmp).text()) as Profile;
    validateProfile(edited);
    upsertProfile(cfg, name, edited);
    console.log(`\u2713 updated profile '${name}'`);
  } catch (e) {
    console.error(`edit failed: ${(e as Error).message}`);
    process.exit(1);
  }
}

function cmdImportCscience(args: string[]) {
  const cfg = loadConfig();
  const env = readByokEnv();
  const key = args[0] ?? "imported";
  if (!env.ANTHROPIC_API_KEY) {
    console.error("no ANTHROPIC_API_KEY found in ~/.claude-science/byok.env");
    process.exit(1);
  }
  // Heuristic: if baseUrl looks like an OpenAI-style gateway (not anthropic.com), mark openai
  const baseUrl = env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
  const isAnthropic = /anthropic\.com/.test(baseUrl);
  const profile: Profile = {
    name: key,
    protocol: isAnthropic ? "anthropic" : "anthropic", // imported config is already in Anthropic protocol
    apiKey: env.ANTHROPIC_API_KEY,
    baseUrl,
    models: env.OPERON_MODELS,
    port: env.PORT ? parseInt(env.PORT, 10) : DEFAULT_PORT,
  };
  try {
    validateProfile(profile);
  } catch (e) {
    console.error(`invalid imported profile: ${(e as Error).message}`);
    process.exit(1);
  }
  upsertProfile(cfg, key, profile);
  console.log(`\u2713 imported current byok.env as profile '${key}' (${profile.baseUrl})`);
}

async function cmdProxy(args: string[]) {
  const sub = args[0] ?? "status";
  if (sub === "status") {
    const alive = await isProxyAlive();
    console.log(`translation proxy: ${alive ? "RUNNING" : "stopped"} (port ${PROXY_PORT})`);
    return;
  }
  if (sub === "start") {
    const cfg = loadConfig();
    const active = getActiveProfile(cfg);
    if (!active || active.profile.protocol !== "openai") {
      console.error("proxy is only used by openai-protocol profiles. Switch to one first.");
      process.exit(1);
    }
    startProxy(active.profile);
    console.log(`\u2713 proxy starting on port ${PROXY_PORT} -> ${active.profile.baseUrl}`);
    return;
  }
  if (sub === "stop") {
    await stopProxy();
    console.log(`\u2713 proxy stopped`);
    return;
  }
  console.error(`usage: csswitch proxy start|stop|status`);
  process.exit(1);
}

async function cmdDetect(args: string[]) {
  const { values, positional } = parseFlags(args);
  const cfg = loadConfig();

  let url: string | undefined = values.url;
  let key: string | undefined = values.key;
  let protocol: Protocol = (values.protocol as Protocol) ?? "openai";
  let profileKey: string | undefined = positional[0];
  let saveTo: string | undefined = values.save;

  // If a profile name is given, use its url/key/protocol
  if (profileKey && cfg.profiles[profileKey]) {
    const p = cfg.profiles[profileKey];
    url = url ?? p.baseUrl;
    key = key ?? p.apiKey;
    protocol = p.protocol;
    if (saveTo) {
      // --save <name> means save detected models back to this profile
      saveTo = profileKey;
    }
  }

  if (!url || !key) {
    console.error("usage: csswitch detect [profile-name] [--url URL --key KEY --protocol openai|anthropic] [--save profile-name]");
    process.exit(1);
  }

  console.log(`Detecting models from ${url} (${protocol})...`);
  const result = await detectModels(url, key, protocol);

  if (!result.ok) {
    console.error(`\u2717 detection failed: ${result.error}`);
    process.exit(1);
  }

  console.log(`\u2713 found ${result.models.length} models:`);
  for (const m of result.models) {
    console.log(`  ${m.id.padEnd(40)} ${m.name}`);
  }

  // Optionally save into a profile
  const targetKey = saveTo ?? profileKey;
  if (targetKey && cfg.profiles[targetKey]) {
    const modelsStr = result.models.map((m) => `${m.id}:${m.name || m.id}`).join(",");
    const p = cfg.profiles[targetKey];
    p.models = modelsStr;
    upsertProfile(cfg, targetKey, p);
    console.log(`\u2713 saved ${result.models.length} models to profile '${targetKey}'`);
  } else if (saveTo) {
    // --save with a new name but no existing profile: just print the models string
    const modelsStr = result.models.map((m) => `${m.id}:${m.name || m.id}`).join(",");
    console.log(`\nOPERON_MODELS:\n${modelsStr}`);
  }
}

function cmdUi(args: string[]) {
  const { values } = parseFlags(args);
  const port = values.port ? parseInt(values.port, 10) : UI_PORT;
  startUiServer(port);
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
}

main().catch((e) => {
  console.error(`error: ${e?.message ?? e}`);
  process.exit(1);
});
