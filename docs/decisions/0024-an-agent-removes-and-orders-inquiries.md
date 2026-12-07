# 0024 An agent can take lines of inquiry out, and put them in order

Status: built, 2026-12-07. Adds to decision 0014. Asked for by the user. Guides: "Having a change
explained" in `docs/mcp.md`, "Explaining a change" in the raven skill.

## Question

An agent could write a line of inquiry (`add_inquiry`) and write it again, but not take one away or
change where it is listed: only the person could remove one, from its panel, and the outline listed
them in the order they were first written. The user found no tool for either.

## Decision

1. **`remove_inquiry`** takes lines of inquiry out of an open review by their ids, several at once,
   with every note in them, the reviewer's own included. It says what is left, in order.
2. **`order_inquiries`** sets the order the outline lists them in, by their ids: those named first,
   as named, then the rest as they were. So an agent can put one first without naming them all.
3. **Ids are how an agent names one.** `add_inquiry` returns its id, and `describe_review` now lists
   every line of inquiry with its id, in the outline's order. A title is not enough: the person's own
   "Notes" has one too.
4. **A call that is wrong changes nothing.** An id the review does not have refuses the whole call,
   naming it and the ids there are; so does an id named twice to `order_inquiries`.
5. **Pages follow within seconds**, as they do a line of inquiry written: they ask for the notes
   every five seconds. A panel whose line of inquiry was taken out says it is no longer in the review.
6. A new line of inquiry still goes last, and one written again keeps its place.

## Checked

- `mcp.test.ts`: three lines of inquiry, their ids from `describe_review`; one put first; one written
  again keeps its place; an id named twice, and an unknown one, refused with nothing moved; two
  removed at once, and an unknown id among them removing nothing.
