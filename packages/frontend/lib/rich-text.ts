import { fillParams, type TextParams } from "./translate";

/**
 * A catalogue sentence with a marked part: "Estás en la lista de
 * <b>{salon}</b>". The page decides what <b> or <a> becomes; the sentence
 * stays whole, so a translation can move the marked part.
 *
 * The marks are read from the sentence before the values go in: a salon
 * named "<b>" is shown as typed, never read as a mark.
 */
export interface RichSegment {
  /** "b", "a"...: the mark around this piece; absent for plain text. */
  tag?: string;
  text: string;
}

export function richSegments(sentence: string, params: TextParams = {}): RichSegment[] {
  const segments: RichSegment[] = [];
  const mark = /<(\w+)>(.*?)<\/\1>/g;
  let from = 0;
  for (let m = mark.exec(sentence); m; m = mark.exec(sentence)) {
    if (m.index > from) segments.push({ text: fillParams(sentence.slice(from, m.index), params) });
    segments.push({ tag: m[1], text: fillParams(m[2], params) });
    from = m.index + m[0].length;
  }
  if (from < sentence.length) segments.push({ text: fillParams(sentence.slice(from), params) });
  return segments;
}
