/** A mistake in what was entered. Its message is shown to the person. */
export class Bad extends Error {}

/** Something that may be a mistake. The person is asked, and can still save it. */
export class Ask extends Error {}
