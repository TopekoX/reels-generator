import type { FC } from "react";
import { Html5Audio, Sequence, staticFile } from "remotion";
import type { AudioMix, ReelContent } from "../lib/content";
import { musicVolume, narrationWindows } from "../lib/mix";
import type { Timeline } from "../lib/timeline";

/** Background music for the whole video, lowered under narration. Narration and scene sounds are placed by StyledVideo. */
export const BackgroundMusic: FC<{ music: NonNullable<AudioMix["music"]>; timeline: Timeline; audio: ReelContent["audio"]; fps: number }> = ({ music, timeline, audio, fps }) => {
  const windows = narrationWindows(timeline, audio, fps);
  return <Html5Audio src={staticFile(music.src)} loop volume={(frame) => musicVolume(frame, windows, music)} />;
};

/** A short sound at the start of a scene. */
export const SceneSound: FC<{ sfx: NonNullable<AudioMix["sceneSfx"]> }> = ({ sfx }) => (
  <Sequence from={0} layout="none">
    <Html5Audio src={staticFile(sfx.src)} volume={sfx.volume ?? 0.5} />
  </Sequence>
);
