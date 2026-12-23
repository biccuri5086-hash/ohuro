import { splitPhrases } from "./phrases";

/** 文を、意味のまとまりごとに折り返す。まとまりの途中では改行しない（Safari など auto-phrase が無い端末のため）。 */
export function Ph({ t }: { t: string }) {
  return (
    <>
      {splitPhrases(t).map((p, i) => (
        <span key={i} style={{ display: "inline-block" }}>
          {p}
        </span>
      ))}
    </>
  );
}
