import { AbsoluteFill, interpolate } from "remotion";
import { AnimatedText } from "../components/AnimatedText";
import { ImageSlot } from "../components/ImageSlot";
import type { SceneProps, StyleDefinition } from "../components/StyledVideo";
import { safeBottom, useAnimFrame, withAlpha, type Theme } from "../lib/theme";

/** Quiet layout: left-aligned type, a thin accent rule, a step counter, no decoration. */
const Background: StyleDefinition["Background"] = ({ theme }) => <AbsoluteFill style={{ backgroundColor: theme.colors.background }} />;

const Rule: React.FC<{ theme: Theme; width?: number }> = ({ theme, width = 160 }) => {
  const frame = useAnimFrame(theme);
  const w = interpolate(frame, [0, 18], [0, width], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return <div style={{ width: w, height: 10, borderRadius: 5, backgroundColor: theme.colors.accent }} />;
};

const column = (theme: Theme, bottom: number): React.CSSProperties => ({
  justifyContent: "center",
  alignItems: "flex-start",
  padding: theme.layout.padding,
  paddingBottom: bottom,
  gap: 44,
});

const Intro: React.FC<SceneProps> = ({ content, theme }) => (
  <AbsoluteFill style={column(theme, safeBottom(theme) - 120)}>
    <Rule theme={theme} />
    <AnimatedText text={content.title} theme={theme} size={theme.layout.titleSize} mode="wipe" align="left" color={theme.colors.text} />
    {content.subtitle && <AnimatedText text={content.subtitle} theme={theme} size={50} mode="wipe" delay={20} align="left" color={theme.colors.muted} weight={500} />}
    {content.introImage && <ImageSlot src={content.introImage} theme={theme} width={880} height={440} />}
  </AbsoluteFill>
);

const Point: React.FC<SceneProps> = ({ content, theme, point, index = 0 }) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <AbsoluteFill style={column(theme, safeBottom(theme))}>
      <div style={{ fontFamily: theme.fontFamily, fontSize: 44, fontWeight: 700, color: theme.colors.accent, letterSpacing: 4 }}>
        {pad(index + 1)} <span style={{ color: withAlpha(theme.colors.muted, 0.6) }}>/ {pad(content.points.length)}</span>
      </div>
      <Rule theme={theme} width={120} />
      <AnimatedText text={point!.text} theme={theme} size={theme.layout.textSize} mode="pop" align="left" weight={700} />
      {point!.image && <ImageSlot src={point!.image} theme={theme} width={880} height={460} />}
    </AbsoluteFill>
  );
};

const Outro: React.FC<SceneProps> = ({ content, theme }) => (
  <AbsoluteFill style={column(theme, theme.layout.padding)}>
    <Rule theme={theme} />
    <AnimatedText text={content.outro} theme={theme} size={84} mode="wipe" align="left" color={theme.colors.text} />
  </AbsoluteFill>
);

export const minimalist: StyleDefinition = { Background, Intro, Point, Outro };
