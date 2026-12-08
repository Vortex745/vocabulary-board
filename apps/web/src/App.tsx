import { extractTemplateVariables } from "@vocabulary-board/core";
import { SurfaceCard } from "@vocabulary-board/ui";
import { Lock, Sparkles } from "lucide-react";

const SAMPLE_PROMPT = "请用 {{语言}} 总结这段 {{主题}} 的核心观点。";

export function App() {
  const vars = extractTemplateVariables(SAMPLE_PROMPT);

  return (
    <main className="min-h-screen bg-background p-8 text-foreground">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5" />
            <h1 className="text-xl font-semibold tracking-tight">
              Vocabulary Board
            </h1>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
            <Lock className="h-3.5 w-3.5" />
            Wails v3 + SQLite + beUI Skeleton
          </span>
        </header>

        <SurfaceCard className="p-5">
          <p className="text-sm font-medium">骨架已就绪</p>
          <p className="mt-2 text-sm text-muted-foreground">{SAMPLE_PROMPT}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {vars.map((name) => (
              <span
                key={name}
                className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground"
              >
                {`{{${name}}}`}
              </span>
            ))}
          </div>
        </SurfaceCard>
      </div>
    </main>
  );
}
