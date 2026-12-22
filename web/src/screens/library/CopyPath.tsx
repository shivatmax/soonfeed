import { Button, copyText, useToast } from "@/ui";

/** Where something is on disk, with a button to copy it. */
export function CopyPath({ path, note }: { path: string; note: string }) {
  const toast = useToast();
  return (
    <div className="lib-path">
      <p className="small muted">{note} <code>{path}</code></p>
      <Button look="quiet" onClick={async () => ((await copyText(path)) ? toast.say("Path copied") : toast.fail(new Error("Copying is blocked here. Select the path and copy it.")))}>Copy path</Button>
    </div>
  );
}
