import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { tripComments } from "./records";

const { editor } = tripComments;

export const TripCommentEditor = Html.component({
  name: "TripCommentEditor",
  restore: false,
  model: Schema.Struct({ editor: editor.Model, lastPost: Schema.Int }),
  message: editor.Message,
  shares: {
    value: ({ model }) => model,
    receives: ["Edit", "Post", "CommentReadChanged", "ClearCommentNotice"],
  },
}).make({
  init: () => ({ editor: editor.init(), lastPost: 0 }),
  update: ($, message) => {
    const result = editor.update($.model.editor, message);
    return $.evolve({
      editor: result.model,
      lastPost: result.outMessage ? $.model.lastPost + 1 : $.model.lastPost,
    }).run(...(result.commands ?? []));
  },
  parts: () => ({}),
});
