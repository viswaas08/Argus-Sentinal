import { useEffect, useState } from 'react';
import { Download, ExternalLink, Package } from 'lucide-react';

const LATEST_RELEASE_PAGE = 'https://github.com/viswaas08/Argus-Sentinal/releases/latest';
const LATEST_RELEASE_API = 'https://api.github.com/repos/viswaas08/Argus-Sentinal/releases/latest';

interface ReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface LatestReleaseData {
  tag_name: string;
  name: string;
  published_at: string;
  html_url: string;
  assets: ReleaseAsset[];
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** idx).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function LatestReleaseTile() {
  const [release, setRelease] = useState<LatestReleaseData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch(LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: LatestReleaseData | null) => {
        if (!cancelled && data && data.tag_name) {
          setRelease(data);
        }
      })
      .catch(() => {
        // Fallback silently to direct /releases/latest link
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const assets = (release?.assets || []).filter(
    (a) =>
      a.name.endsWith('.exe') ||
      a.name.endsWith('.msi') ||
      a.name.endsWith('.deb') ||
      a.name.endsWith('.rpm') ||
      a.name.endsWith('.AppImage') ||
      a.name === 'SHA256SUMS.txt'
  );

  return (
    <div className="rounded-xl border border-cyan-500/30 bg-slate-900/70 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
            <Package className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-semibold text-slate-100">Latest GitHub Release</h2>
              {release?.tag_name && (
                <span className="rounded-full bg-cyan-500/20 px-2.5 py-0.5 text-xs font-medium text-cyan-300">
                  {release.tag_name}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              {loading
                ? 'Checking latest release packages from GitHub...'
                : release
                ? `Published ${new Date(release.published_at).toLocaleDateString()} • Connection Center bundles the Host Agent`
                : 'Download Argus Sentinel Connection Center & Host Agent packages directly from GitHub.'}
            </p>
          </div>
        </div>
        <a
          href={release?.html_url || LATEST_RELEASE_PAGE}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
        >
          Open Latest Release <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      {assets.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((asset) => {
            const isRecommended = asset.name.includes('Desktop-Setup') && asset.name.endsWith('.exe');
            return (
              <a
                key={asset.name}
                href={asset.browser_download_url}
                target="_blank"
                rel="noopener noreferrer"
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                  isRecommended
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700 hover:bg-slate-800/60'
                }`}
              >
                <span className="truncate font-medium" title={asset.name}>
                  {asset.name}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-slate-400">
                  {formatBytes(asset.size)}
                  <Download className="h-3 w-3" />
                </span>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
