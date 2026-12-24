/** A mistake in what was entered. Its message is shown to the person. */
export class Bad extends Error {}

/** Something that may be a mistake. The person is asked, and can still save it by sending the entry again with `key` set to true. */
export class Ask extends Error {
  key: string;
  /** The two answers offered: leave it, or save it anyway. */
  answers: [leave: string, save: string];
  /** Set when the first answer also saves, in another way: the entry is sent again with this key instead. */
  otherKey: string | undefined;
  constructor(question: string, key: string, answers: [leave: string, save: string], otherKey?: string) { super(question); this.key = key; this.answers = answers; this.otherKey = otherKey; }
}
