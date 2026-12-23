import DOMPurify from "dompurify";

export function Bio() {
  const bio = new URLSearchParams(window.location.search).get("bio");
  return <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(bio) }} />;
}
