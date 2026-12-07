import type { FC } from "react";
import { AbsoluteFill, Html5Audio, Sequence, staticFile } from "remotion";
import { VIDEO, type AudioClip, type Point, type ReelContent } from "../lib/content";
import type { Theme } from "../lib/theme";
import { buildTimeline, NARRATION_LEAD_SECONDS } from "../lib/timeline";
import { Caption } from "./Caption";
import { SceneTransition } from "./SceneTransition";

export type SceneProps = {
  content: ReelContent;
  theme: Theme;
  point?: Point;
  index?: number;
};

/** A visual style = a background plus three scene components. */
export type StyleDefinition = {
  Background: FC<{ theme: Theme }>;
  Intro: FC<SceneProps>;
  Point: FC<SceneProps>;
  Outro: FC<SceneProps>;
};

const Narration: FC<{ clip?: AudioClip | null }> = ({ clip }) =>
  clip ? (
    <Sequence from={Math.round(NARRATION_LEAD_SECONDS * VIDEO.fps)} layout="none">
      <Html5Audio src={staticFile(clip.src)} />
    </Sequence>
  ) : null;

/** Lays out intro / point / outro scenes on the shared timeline, with transitions and captions. */
export const StyledVideo: FC<{ content: ReelContent; theme: Theme; definition: StyleDefinition }> = ({
  content,
  theme,
  definition: { Background, Intro, Point, Outro },
}) => {
  const tl = buildTimeline(content, VIDEO.fps);
  const common = { content, theme };

  return (
    <AbsoluteFill>
      <Background theme={theme} />
      <Sequence from={tl.intro.from} durationInFrames={tl.intro.duration}>
        <Narration clip={content.audio?.intro} />
        <SceneTransition theme={theme}>
          <Intro {...common} />
        </SceneTransition>
      </Sequence>
      {content.points.map((point, index) => (
        <Sequence key={index} from={tl.points[index].from} durationInFrames={tl.points[index].duration}>
          <Narration clip={content.audio?.points[index]} />
          <SceneTransition theme={theme}>
            <Point {...common} point={point} index={index} />
            {point.caption && <Caption text={point.caption} theme={theme} />}
          </SceneTransition>
        </Sequence>
      ))}
      <Sequence from={tl.outro.from} durationInFrames={tl.outro.duration}>
        <Narration clip={content.audio?.outro} />
        <SceneTransition theme={theme}>
          <Outro {...common} />
        </SceneTransition>
      </Sequence>
    </AbsoluteFill>
  );
};
