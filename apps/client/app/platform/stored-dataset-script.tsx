export type StoredDatasetScriptOptions<Value extends string = string> = Readonly<{
  storageKey: string;
  datasetKey: string;
  allowed: readonly Value[];
  fallback: NoInfer<Value>;
}>;

function scriptLiteral(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

export function storedDatasetScriptSource({ storageKey, datasetKey, allowed, fallback }: StoredDatasetScriptOptions): string {
  const field = scriptLiteral(datasetKey);
  const otherwise = scriptLiteral(fallback);
  return `try{var v=window.localStorage.getItem(${scriptLiteral(storageKey)});document.documentElement.dataset[${field}]=${scriptLiteral(allowed)}.indexOf(v)<0?${otherwise}:v}catch(e){document.documentElement.dataset[${field}]=${otherwise}}`;
}

export function StoredDatasetScript(options: StoredDatasetScriptOptions) {
  return <script dangerouslySetInnerHTML={{ __html: storedDatasetScriptSource(options) }} />;
}
