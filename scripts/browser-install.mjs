// Downloads the exact headless Chrome that the installed puppeteer-core was
// built against (its pinned revision), and prints the executable's path on
// the last line. Used by CI so browser runs are reproducible; the only
// network access is this download, which CI caches.
import { install, computeExecutablePath, detectBrowserPlatform, Browser } from '@puppeteer/browsers';
import { PUPPETEER_REVISIONS } from 'puppeteer-core/internal/revisions.js';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const cacheDir = process.env.PUPPETEER_CACHE_DIR ?? join(homedir(), '.cache', 'puppeteer');
const browser = Browser.CHROMEHEADLESSSHELL;
const buildId = PUPPETEER_REVISIONS['chrome-headless-shell'];
const platform = detectBrowserPlatform();
const executable = computeExecutablePath({ cacheDir, browser, buildId, platform });
if (!existsSync(executable)) await install({ cacheDir, browser, buildId, platform });
console.error(`chrome-headless-shell ${buildId}`);
console.log(executable);
