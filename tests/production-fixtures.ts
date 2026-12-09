import type { ScriptDraft } from "../core/planning/schema";

export const words = (n: number) => Array.from({ length: n }, () => "kata").join(" ");
export const scene = (role: "hook" | "point" | "outro", n: number, over: Record<string, unknown> = {}) => ({
  role,
  narration: words(n),
  onScreenText: `Judul ${role}`,
  caption: "",
  visual: "diagram",
  code: "",
  sourceRefs: [] as string[],
  ...over,
});
export const draft = (over: Partial<ScriptDraft> = {}): ScriptDraft => ({
  hookType: "pertanyaan",
  hookAlternatives: [],
  scenes: [
    scene("hook", 8, { onScreenText: "Apa itu wadah?", caption: "Satu paket", narration: "Pernah bingung soal kontainer? Ini jawabannya." }),
    scene("point", 20, { onScreenText: "Paket aplikasi", visual: "ilustrasi container berisi aplikasi", caption: "Aplikasi dan kebutuhannya" }),
    scene("point", 20, { onScreenText: "Jalan di mana saja", visual: "sebuah laptop menjalankan aplikasi", code: "run app\nrun again" }),
    scene("point", 20, { onScreenText: "Tanpa gambar cocok", visual: "sesuatu yang abstrak" }),
    scene("outro", 8, { onScreenText: "Sampai jumpa", narration: "Ikuti untuk tips berikutnya." }),
  ],
  caption: "Belajar singkat",
  hashtags: ["belajar", "tips", "singkat"],
  ...over,
});

