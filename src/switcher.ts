import { type Config, type Profile, DEFAULT_PORT } from "./types.ts";
import { getStatus, stopDaemon, startDaemon, waitForDaemon, writeByokEnv, isPortListening, forceKillPort } from "./cscience.ts";
import { startProxy, stopProxy, isProxyAlive } from "./proxy-manager.ts";
import { saveConfig } from "./config.ts";

export interface SwitchResult {
  ok: boolean;
  profileKey: string;
  profile: Profile;
  usedProxy: boolean;
  daemonRunning: boolean;
  port: number;
  message: string;
}

/**
 * Switch to a profile:
 * 1. stop daemon (if running)
 * 2. write byok.env (pointing at proxy for openai profiles)
 * 3. if openai: start local translation proxy
 * 4. start daemon detached
 * 5. verify it came up
 * On failure, attempt rollback to previous active profile.
 */
export async function switchTo(
  cfg: Config,
  profileKey: string,
  opts: { restart?: boolean } = {},
): Promise<SwitchResult> {
  const restart = opts.restart ?? true;
  const profile = cfg.profiles[profileKey];
  if (!profile) throw new Error(`no such profile: '${profileKey}'`);
  const previousActive = cfg.active;
  const port = profile.port ?? DEFAULT_PORT;
  const useProxy = profile.protocol === "openai";

  // 1. Stop daemon if running (or kill zombie holding the port)
  if (restart) {
    const beforeStatus = getStatus();
    if (beforeStatus.running) {
      stopDaemon();
      await Bun.sleep(800);
    } else if (isPortListening(port)) {
      // Zombie: status says stopped but port is occupied. Force kill.
      forceKillPort(port);
      await Bun.sleep(1000);
    }
  }

  // 2. Stop proxy if we no longer need it (switching to anthropic)
  if (!useProxy) {
    await stopProxy();
  }

  // 3. Write byok.env
  writeByokEnv(profile, useProxy);

  // 4. Start proxy if needed
  if (useProxy) {
    startProxy(profile);
    // wait for proxy to be ready
    let ready = false;
    for (let i = 0; i < 20; i++) {
      if (await isProxyAlive()) { ready = true; break; }
      await Bun.sleep(250);
    }
    if (!ready) {
      // rollback
      if (previousActive && previousActive !== profileKey && cfg.profiles[previousActive]) {
        return rollback(cfg, profileKey, previousActive, "proxy failed to start");
      }
      return fail(profileKey, profile, useProxy, "translation proxy failed to start on :" + port);
    }
  }

  // 5. Start daemon
  if (restart) {
    startDaemon(port);
    try {
      await waitForDaemon(port, 30000);
    } catch (e) {
      // rollback
      if (previousActive && previousActive !== profileKey && cfg.profiles[previousActive]) {
        return rollback(cfg, profileKey, previousActive, `daemon failed: ${(e as Error).message}`);
      }
      return fail(profileKey, profile, useProxy, `daemon failed to start: ${(e as Error).message}`);
    }
  }

  // 6. Persist active
  cfg.active = profileKey;
  cfg.lastPort = port;
  saveConfig(cfg);

  const status = getStatus();
  return {
    ok: true,
    profileKey,
    profile,
    usedProxy: useProxy,
    daemonRunning: status.running,
    port,
    message: useProxy
      ? `switched to '${profile.name}' (OpenAI proxy -> ${profile.baseUrl})`
      : `switched to '${profile.name}' (direct)`,
  };
}

function fail(key: string, p: Profile, usedProxy: boolean, msg: string): SwitchResult {
  return {
    ok: false,
    profileKey: key,
    profile: p,
    usedProxy,
    daemonRunning: false,
    port: p.port ?? DEFAULT_PORT,
    message: msg,
  };
}

async function rollback(
  cfg: Config,
  failedKey: string,
  prevKey: string,
  reason: string,
): Promise<SwitchResult> {
  const prev = cfg.profiles[prevKey];
  const prevUseProxy = prev.protocol === "openai";
  if (!prevUseProxy) await stopProxy();
  writeByokEnv(prev, prevUseProxy);
  if (prevUseProxy) {
    startProxy(prev);
    await Bun.sleep(1000);
  }
  startDaemon(prev.port ?? DEFAULT_PORT);
  try { await waitForDaemon(prev.port ?? DEFAULT_PORT, 30000); } catch {}
  cfg.active = prevKey;
  saveConfig(cfg);
  return {
    ok: false,
    profileKey: failedKey,
    profile: cfg.profiles[failedKey],
    usedProxy: false,
    daemonRunning: getStatus().running,
    port: prev.port ?? DEFAULT_PORT,
    message: `switch to '${failedKey}' failed (${reason}); rolled back to '${prevKey}'`,
  };
}
