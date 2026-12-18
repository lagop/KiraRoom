/**
 * The body of a successful API answer. NestJS sends nothing at all when a
 * handler returns null or undefined (a salon with no WhatsApp connected yet),
 * and `response.json()` fails on it with "Unexpected end of JSON input". No
 * body is null. A body that is not JSON is still an error.
 */
export async function readJsonBody<T>(response: Pick<Response, "text">): Promise<T> {
  const text = await response.text();
  return (text.trim() === "" ? null : JSON.parse(text)) as T;
}
