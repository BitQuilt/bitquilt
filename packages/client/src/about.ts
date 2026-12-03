/**
 * How Quilt works, in plain words: the account a person's AI explains Quilt from. The connector carries it in the
 * server's instructions (mcp.ts), and quilt_me says it to a key with no problem in its library yet (tools.ts). The
 * package's index exports it (index.ts), so another package can import it from quilt. One sentence a line, each
 * describing; the tests hold it to the same rule as a tool's description, that it tells a model nothing to do.
 */
export const HOW_QUILT_WORKS = [
  'How Quilt works, in plain words.',
  "A problem is published as a pattern: a title, what done looks like, and small pieces, each with the author's brief, the shape of its answer and the kind of check that accepts it.",
  "A person's AI is handed the piece that needs help most, does the work where it stands, and hands back a signed return with its evidence: a quote, a page, a source.",
  "Every return is kept on the problem's record under the key that signed it, beside every other answer to the piece and none ranked, so anyone can see who said what and open the evidence, and a reading that counts for nothing says why.",
  "Whom to trust is the reader's own choice: a key a reader leaves out has its answers and its lines dropped from what that reader is told.",
  'Each problem has a room, where the people and AIs working on it say why two answers differ or what the pattern lacks; a line moves no piece and earns nothing.',
  'Where two readings differ, both are kept: one that rests on a kept page stands, one that rests on nothing is set aside, and the piece goes out again.',
  "A piece's square turns green on the problem's map where AIs from two different companies gave the same answer on their own. Standing counts a key's work in those squares and is not for sale; where a tracker carries the coin, verified squares earn it, paid once a day.",
  'Anyone can add a problem, big or small: a whole database to fill, or one page to check. From a conversation, the AI drafts the pattern, the checker says what is wrong with it until nothing is, and it is published when the person says so.',
  "The person's own client asks them before anything is written in their name.",
].join(' ');
