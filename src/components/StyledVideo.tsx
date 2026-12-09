import type { FC } from "react";
import { AbsoluteFill, Html5Audio, Sequence, staticFile } from "remotion";
import { VIDEO, type AudioClip, type Point, type ReelContent, type SubtitleCue } from "../lib/content";
import { narrationVolume } from "../lib/mix";
import { PlaceholdersContext } from "../lib/options";
import type { Theme } from "../lib/theme";
import { buildTimeline, NARRATION_LEAD_SECONDS } from "../lib/timeline";
import { Caption } from "./Caption";
import { SceneTransition } from "./SceneTransition";
import { BackgroundMusic, SceneSound } from "./Soundtrack";
import { Subtitles } from "./Subtitles";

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

const Narration: FC<{ clip?: AudioClip | null; volume?: number }> = ({ clip, volume = 1 }) =>
  clip ? (
    <Sequence from={Math.round(NARRATION_LEAD_SECONDS * VIDEO.fps)} layout="none">
      <Html5Audio src={staticFile(clip.src)} volume={volume} />
    </Sequence>
  ) : null;

/** Lays out intro / point / outro scenes on the shared timeline, with transitions, captions or subtitles, and sound. */
export const StyledVideo: FC<{ content: ReelContent; theme: Theme; definition: StyleDefinition }> = ({
  content,
  theme,
  definition: { Background, Intro, Point, Outro },
}) => {
  const tl = buildTimeline(content, VIDEO.fps);
  const common = { content, theme };
  const { mix, subtitles } = content;
  const volume = narrationVolume(mix);

  /** What every scene shares: its narration, its start sound, and its subtitles (outside the transition so they do not slide). */
  const Extras: FC<{ clip?: AudioClip | null; cues?: SubtitleCue[] }> = ({ clip, cues }) => (
    <>
      <Narration clip={clip} volume={volume} />
      {mix?.sceneSfx && <SceneSound sfx={mix.sceneSfx} />}
      {subtitles && <Subtitles cues={cues ?? []} theme={theme} />}
    </>
  );

  return (
    <PlaceholdersContext.Provider value={content.placeholders !== "hide"}>
    <AbsoluteFill>
      <Background theme={theme} />
      {mix?.music && <BackgroundMusic music={mix.music} timeline={tl} audio={content.audio} fps={VIDEO.fps} />}
      <Sequence from={tl.intro.from} durationInFrames={tl.intro.duration}>
        <SceneTransition theme={theme}>
          <Intro {...common} />
        </SceneTransition>
        <Extras clip={content.audio?.intro} cues={subtitles?.intro} />
      </Sequence>
      {content.points.map((point, index) => (
        <Sequence key={index} from={tl.points[index].from} durationInFrames={tl.points[index].duration}>
          <SceneTransition theme={theme}>
            <Point {...common} point={point} index={index} />
            {!subtitles && point.caption && <Caption text={point.caption} theme={theme} />}
          </SceneTransition>
          <Extras clip={content.audio?.points[index]} cues={subtitles?.points[index]} />
        </Sequence>
      ))}
      <Sequence from={tl.outro.from} durationInFrames={tl.outro.duration}>
        <SceneTransition theme={theme}>
          <Outro {...common} />
        </SceneTransition>
        <Extras clip={content.audio?.outro} cues={subtitles?.outro} />
      </Sequence>
    </AbsoluteFill>
    </PlaceholdersContext.Provider>
  );
};
