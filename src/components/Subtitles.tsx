import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { SubtitleCue } from "../lib/content";
import { activeCue } from "../lib/mix";
import type { Theme } from "../lib/theme";

/** Burned-in subtitle line, in the caption position (above the Reels UI zone). */
export const Subtitles: React.FC<{ cues: SubtitleCue[]; theme: Theme }> = ({ cues, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const seconds = frame / fps;
  const cue = activeCue(cues, seconds);
  if (!cue) return null;
  const { captionSize, captionBottom, padding } = theme.layout;
  const fade = interpolate(seconds, [cue.start, cue.start + 0.1], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  return (
    <div style={{ position: "absolute", left: padding, right: padding, bottom: captionBottom, display: "flex", justifyContent: "center", opacity: fade }}>
      <div
        style={{
          backgroundColor: theme.colors.captionBg,
          color: theme.colors.captionText,
          fontFamily: theme.fontFamily,
          fontSize: captionSize,
          fontWeight: 700,
          lineHeight: 1.3,
          textAlign: "center",
          padding: "20px 34px",
          borderRadius: 24,
          maxWidth: "100%",
        }}
      >
        {cue.text}
      </div>
    </div>
  );
};
