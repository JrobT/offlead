// B1: the /dev/propa-apps gallery. The PropaApps mark at its four sizes (16, 20, 24, 48 px) on
// `bg` and on `surface`, the "Offlead is made by" line, and the mark beside the "offlead"
// wordmark to show it stays quiet. The theme follows the system, so look at it in both.
// Dev only.
import { MadeBy, PropaAppsMark } from '../ui/PropaAppsMark';
import { PROPAAPPS_SIZES, type PropaAppsSize } from '../ui/propaAppsMarkArt';

const SIZES = Object.keys(PROPAAPPS_SIZES) as PropaAppsSize[];

export default function PropaAppsGallery() {
  return (
    <div className="flex flex-col gap-space-4 bg-bg p-space-3 font-body text-text">
      <h1 className="m-0 font-display text-title font-black">PropaApps mark</h1>
      {(['bg-bg', 'bg-surface'] as const).map((fill) => (
        <section
          key={fill}
          data-testid={`mark-on-${fill}`}
          className={`flex flex-col gap-space-3 rounded-lg p-space-3 text-text-muted ${fill} ${fill === 'bg-bg' ? 'border border-border-subtle' : ''}`}
        >
          {SIZES.map((size) => (
            <div key={size} className="flex items-center gap-space-3">
              <span className="w-20 text-caption">
                {size} {PROPAAPPS_SIZES[size]}px
              </span>
              <PropaAppsMark size={size} />
            </div>
          ))}
          <MadeBy />
        </section>
      ))}
      <section className="flex flex-wrap items-center gap-space-3 rounded-lg bg-surface p-space-3">
        <span className="font-display text-title font-black text-primary">offlead</span>
        <span className="text-text-muted">
          <PropaAppsMark size="md" />
        </span>
      </section>
    </div>
  );
}
