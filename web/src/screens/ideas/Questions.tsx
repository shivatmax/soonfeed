/** A few questions before writing, one at a time in one sheet. Every one can be skipped. */
import { useState } from "react";
import { isBusy, useCancelJob, useJobDone, useJobs, useStartJob } from "@/lib/jobs";
import { Button, Failed, Loading, useToast } from "@/ui";
import { type Question, useQuestions } from "./api";

export type Answers = Record<string, string>; // question -> what they typed
export const said = (a: Answers) => Object.entries(a).filter(([, v]) => v.trim()).map(([question, answer]) => ({ question, answer }));

export function Questions({ ideaId, engine, answers, onChange }: { ideaId: number; engine: boolean; answers: Answers; onChange: (a: Answers) => void }) {
  const fixed = useQuestions(ideaId), jobs = useJobs("questions"), start = useStartJob(), cancel = useCancelJob(), toast = useToast();
  const [better, setBetter] = useState<Question[] | null>(null), [at, setAt] = useState<string | null>(null);
  const mine = jobs.data?.filter((j) => j.input.idea_id === ideaId), last = mine?.[0];
  const base = better ?? fixed.data ?? [];
  // a question that was answered stays in the list: what is saved is always there to see
  const list = [...new Set([...Object.keys(answers).filter((x) => !base.some((b) => b.question === x)), ...base.map((b) => b.question)])].map((question) => ({ question }));
  const i = Math.max(0, list.findIndex((x) => x.question === at)), q = list[i];
  useJobDone(mine, (j) => {
    if (j.status === "done") { 
      const next = j.result.questions as Question[];
      setBetter(next);
      if (!q || !answers[q.question]?.trim()) setAt(next[0]?.question ?? null); // stay with an answer being typed
      else setAt(q.question);
    }
    else if (j.status === "error") toast.fail(new Error(j.error));
  });
  if (fixed.isPending) return <Loading rows={1} />;
  if (fixed.error) return <Failed what="The questions" error={fixed.error} retry={() => fixed.refetch()} />;
  if (!q) return null;
  const busy = !!last && isBusy(last);
  return (
    <div className="ideas-ask">
      <p className="small muted">Question {i + 1} of {list.length}. Skip any you like. Your answers are kept and count as facts.</p>
      <label className="field"><span>{q.question}</span>
        <textarea key={q.question} className="input" rows={3} maxLength={2000} value={answers[q.question] ?? ""} onChange={(e) => onChange({ ...answers, [q.question]: e.target.value })} />
      </label>
      <div className="ideas-row">
        {i > 0 && <Button look="plain" onClick={() => setAt(list[i - 1]!.question)}>Back</Button>}
        {i < list.length - 1 && <Button look="quiet" onClick={() => setAt(list[i + 1]!.question)}>{answers[q.question]?.trim() ? "Next" : "Skip"}</Button>}
        {engine && !better && (busy
          ? <><span className="small muted" role="status">{last.progress || "Waiting to start"}</span><Button look="plain" onClick={() => cancel.mutate(last.id, { onError: toast.fail })}>Cancel</Button></>
          : <Button look="plain" disabled={start.isPending} onClick={() => start.mutate({ kind: "questions", input: { idea_id: ideaId } }, { onError: toast.fail })}>Ask better questions</Button>)}
      </div>
    </div>
  );
}
