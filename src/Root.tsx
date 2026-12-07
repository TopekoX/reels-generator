import { Composition } from "remotion";
import defaultContent from "../content/default.json";
import { ReelsVideo } from "./ReelsVideo";
import { validateContent, VIDEO, type ReelContent, type StyleId } from "./lib/content";
import { buildTimeline } from "./lib/timeline";

const content = defaultContent as ReelContent;

/** Length depends on narration, so it is computed from the props. */
const durationOf = (props: ReelContent): number => {
  const errors = validateContent(props);
  if (errors.length > 0) throw new Error(`Invalid content:\n- ${errors.join("\n- ")}`);
  return buildTimeline(props, VIDEO.fps).total;
};

const common = {
  component: ReelsVideo,
  width: VIDEO.width,
  height: VIDEO.height,
  fps: VIDEO.fps,
  durationInFrames: durationOf(content),
  calculateMetadata: ({ props }: { props: ReelContent }) => ({
    durationInFrames: durationOf(props),
  }),
};

/** Same Docker content, one composition per style. */
const EXAMPLES: { id: string; style: StyleId }[] = [
  { id: "DockerWhiteboard", style: "whiteboard" },
  { id: "DockerPresenter", style: "animation-presenter" },
  { id: "DockerCode", style: "code-explainer" },
];

export const Root: React.FC = () => (
  <>
    {/* Style comes from content/default.json (or --props). */}
    <Composition id="ReelsVideo" {...common} defaultProps={content} />
    {EXAMPLES.map(({ id, style }) => (
      <Composition key={id} id={id} {...common} defaultProps={{ ...content, style }} />
    ))}
  </>
);
