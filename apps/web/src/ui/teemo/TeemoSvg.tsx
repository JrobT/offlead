// The Teemo drawing as React SVG, shared by the static first render (Teemo.tsx)
// and the animated layer (TeemoAnimated.tsx). Nothing here imports Motion: the
// two callers differ only in the "slots" that wrap the animatable groups
// (a plain <g> or a <motion.g>), so both produce the same markup and geometry.
import type { Ref, ReactNode } from 'react';
import { cx } from '../cx';
import {
  isGroup,
  placeTransform,
  SILHOUETTE_ROLES,
  TEEMO_ART,
  TEEMO_BOX,
  type Group,
  type GroupName,
  type Part,
  type TeemoPose,
} from './art';

export interface TeemoProps {
  /**
   * idle (home: breathes, blinks, one wag), sniff (loading loops), celebrate
   * (summary: one hop and a wag), rest (empty states: lying down) and oops
   * (gentle errors: a head tilt).
   */
  pose?: TeemoPose;
  /** Pixel size of the square. DESIGN.md §6 empty states use 120. */
  size?: number;
  /**
   * The accessible name. Leave it out where Teemo sits beside text that says
   * the same thing (every current use): he is then decorative and hidden
   * from screen readers.
   */
  label?: string;
  /**
   * `auto` outlines him only in the dark theme (DESIGN.md §7, a 3px
   * `#cbd7cf` line); `always` is the sticker look; `never` turns it off.
   */
  outline?: 'auto' | 'always' | 'never';
  className?: string;
}

/** How the two renderers wrap the groups that get animated. */
export interface Slots {
  /** A named group (tail, head, eyes...): the element Motion animates. */
  named(name: GroupName, pivot: [number, number], children: ReactNode): ReactNode;
  /** The ground shadow's wrapper. */
  shadow(children: ReactNode): ReactNode;
}

const role = (r: string) => `var(--ol-teemo-${r})`;

function renderPart(p: Part, key: string, silhouette: string | null): ReactNode {
  if (silhouette) {
    if (!p.fill || !SILHOUETTE_ROLES.has(p.fill)) return null;
    return <path key={key} d={p.d} style={{ fill: silhouette, stroke: silhouette }} />;
  }
  if (p.stroke) {
    return (
      <path
        key={key}
        d={p.d}
        fill="none"
        strokeWidth={p.width ?? 1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ stroke: role(p.stroke) }}
      />
    );
  }
  return <path key={key} d={p.d} style={{ fill: role(p.fill ?? 'fur') }} />;
}

function renderGroup(g: Group, key: string, silhouette: string | null, slots: Slots): ReactNode {
  const children = g.children.map((c, i) =>
    isGroup(c)
      ? renderGroup(c, `${key}.${i}`, silhouette, slots)
      : renderPart(c, `${key}.${i}`, silhouette),
  );
  // The placement is an attribute; the animation is a CSS transform on an
  // inner group, so the two never overwrite each other.
  const inner = g.name ? slots.named(g.name, g.pivot ?? [0, 0], children) : children;
  const transform = placeTransform(g.place);
  return transform ? (
    <g key={key} transform={transform}>
      {inner}
    </g>
  ) : (
    <g key={key}>{inner}</g>
  );
}

export interface TeemoSvgProps extends TeemoProps {
  pose: TeemoPose;
  size: number;
  outline: NonNullable<TeemoProps['outline']>;
  slots: Slots;
  /** `data-animated`: true while the pose's movement is playing. */
  animated: boolean;
  svgRef?: Ref<SVGSVGElement>;
}

export function TeemoSvg({
  pose,
  size,
  label,
  outline,
  className,
  slots,
  animated,
  svgRef,
}: TeemoSvgProps) {
  const art = TEEMO_ART[pose];
  // Outline: 3 px at any size, drawn as a stroke twice that width behind the art.
  const outlineColour =
    outline === 'never' ? null : outline === 'always' ? 'var(--ol-share-outline)' : role('outline');
  const outlineWidth = (2 * Math.max(1.5, Math.min(3, size / 40)) * TEEMO_BOX) / size;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${TEEMO_BOX} ${TEEMO_BOX}`}
      width={size}
      height={size}
      overflow="visible"
      data-testid="teemo"
      data-pose={pose}
      data-animated={animated ? 'true' : 'false'}
      className={cx('shrink-0', className)}
      {...(label
        ? { role: 'img', 'aria-label': label }
        : { 'aria-hidden': true, focusable: false })}
    >
      {label && <title>{label}</title>}
      {slots.shadow(renderPart(art.shadow, 'shadow', null))}
      {outlineColour && (
        <g data-layer="outline" strokeWidth={outlineWidth} strokeLinejoin="round">
          {renderGroup(art.root, 'o', outlineColour, slots)}
        </g>
      )}
      <g data-layer="art">{renderGroup(art.root, 'a', null, slots)}</g>
    </svg>
  );
}
