import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

export type H<Message> = Html.H<Message>;
export type Child<Message = never> = View.Content<Message> | string;
