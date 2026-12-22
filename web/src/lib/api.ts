export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Every request to the local server goes through here, so every failure has a sentence people can read. */
export async function api<T>(path: string, init: { method?: string; json?: unknown; form?: FormData; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? (init.json !== undefined || init.form ? "POST" : "GET"),
      headers: init.json !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init.json !== undefined ? JSON.stringify(init.json) : init.form,
      signal: init.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "Soonfeed isn't answering. Is it still running?");
  }
  if (!res.ok) {
    const detail = await res.json().then((d) => d?.detail, () => null);
    throw new ApiError(res.status, typeof detail === "string" ? detail : `That didn't work (error ${res.status}).`);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Path inside one project: projectPath("acorn", "/posts"). */
export const projectPath = (slug: string, path = "") => `/p/${encodeURIComponent(slug)}${path}`;
/** Address of a library file; assets carry a path relative to their project. */
export const fileUrl = (slug: string, asset: { url: string }) => `/api${projectPath(slug)}/${asset.url}`;
