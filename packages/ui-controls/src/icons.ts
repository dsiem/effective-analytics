import type { H } from "./view.js";

const shapes = {
  ellipsis: <Message>(h: H<Message>) => [
    h.path.attr("d", "M5 12h.01M12 12h.01M19 12h.01").attr("stroke-width", "3"),
  ],
  "panel-right": <Message>(h: H<Message>) => [
    h.rect
      .attr("x", "3")
      .attr("y", "4")
      .attr("width", "18")
      .attr("height", "16")
      .attr("rx", "2"),
    h.path.attr("d", "M14 4v16"),
  ],
  link: <Message>(h: H<Message>) => [
    h.path.attr(
      "d",
      "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
    ),
  ],
  hash: <Message>(h: H<Message>) => [
    h.path.attr("d", "M4 9h16M4 15h16M10 3 6 21M18 3l-4 18"),
  ],
  text: <Message>(h: H<Message>) => [
    h.path.attr("d", "M4 7V4h16v3M12 4v16M8 20h8"),
  ],

  pause: <Message>(h: H<Message>) => [
    h.path.attr("d", "M8 5v14M16 5v14").attr("stroke-width", "3"),
  ],
  play: <Message>(h: H<Message>) => [h.path.attr("d", "M6 4l13 8-13 8z")],
  filter: <Message>(h: H<Message>) => [
    h.path.attr("d", "M3 6h18M6 12h12M10 18h4"),
  ],
  "rotate-cw": <Message>(h: H<Message>) => [
    h.path.attr("d", "M20 7v5h-5"),
    h.path.attr("d", "M20 12a8 8 0 1 0-2.34 5.66"),
  ],
  "arrow-down-up": <Message>(h: H<Message>) => [
    h.path.attr("d", "m3 16 4 4 4-4M7 20V4m6 4 4-4 4 4m-4-4v16"),
  ],
  users: <Message>(h: H<Message>) => [
    h.circle.attr("cx", "9").attr("cy", "7").attr("r", "3.5"),
    h.path.attr(
      "d",
      "M2 20v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M16 4a3.5 3.5 0 0 1 0 6.5M18 14a5 5 0 0 1 4 5v1",
    ),
  ],
  lock: <Message>(h: H<Message>) => [
    h.rect
      .attr("x", "4")
      .attr("y", "10")
      .attr("width", "16")
      .attr("height", "11")
      .attr("rx", "2"),
    h.path.attr("d", "M8 10V7a4 4 0 0 1 8 0v3"),
  ],
  search: <Message>(h: H<Message>) => [
    h.path.attr("d", "m21 21-4.3-4.3"),
    h.circle.attr("cx", "11").attr("cy", "11").attr("r", "8"),
  ],
  "layout-dashboard": <Message>(h: H<Message>) => [
    h.rect
      .attr("width", "7")
      .attr("height", "9")
      .attr("x", "3")
      .attr("y", "3")
      .attr("rx", "1"),
    h.rect
      .attr("width", "7")
      .attr("height", "5")
      .attr("x", "14")
      .attr("y", "3")
      .attr("rx", "1"),
    h.rect
      .attr("width", "7")
      .attr("height", "9")
      .attr("x", "14")
      .attr("y", "12")
      .attr("rx", "1"),
    h.rect
      .attr("width", "7")
      .attr("height", "5")
      .attr("x", "3")
      .attr("y", "16")
      .attr("rx", "1"),
  ],
  "table-2": <Message>(h: H<Message>) => [
    h.path.attr(
      "d",
      "M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2V9M9 21H5a2 2 0 0 1-2-2V9m0 0h18",
    ),
  ],
  layers: <Message>(h: H<Message>) => [
    h.path.attr("d", "m12 3 9 5-9 5-9-5 9-5Z"),
    h.path.attr("d", "m3 12 9 5 9-5M3 16l9 5 9-5"),
  ],
  map: <Message>(h: H<Message>) => [
    h.path.attr(
      "d",
      "M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z",
    ),
    h.path.attr("d", "M15 5.764v15"),
    h.path.attr("d", "M9 3.236v15"),
  ],
  "book-open": <Message>(h: H<Message>) => [
    h.path.attr("d", "M12 7v14"),
    h.path.attr(
      "d",
      "M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
    ),
  ],
  sparkles: <Message>(h: H<Message>) => [
    h.path.attr(
      "d",
      "M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z",
    ),
    h.path.attr("d", "M20 3v4"),
    h.path.attr("d", "M22 5h-4"),
    h.path.attr("d", "M4 17v2"),
    h.path.attr("d", "M5 18H3"),
  ],
  "car-taxi-front": <Message>(h: H<Message>) => [
    h.path.attr("d", "M10 2h4"),
    h.path.attr(
      "d",
      "m21 8-2 2-1.5-3.7A2 2 0 0 0 15.646 5H8.4a2 2 0 0 0-1.903 1.257L5 10 3 8",
    ),
    h.path.attr("d", "M7 14h.01"),
    h.path.attr("d", "M17 14h.01"),
    h.rect
      .attr("width", "18")
      .attr("height", "8")
      .attr("x", "3")
      .attr("y", "10")
      .attr("rx", "2"),
    h.path.attr("d", "M5 18v2"),
    h.path.attr("d", "M19 18v2"),
  ],
  "circle-dollar-sign": <Message>(h: H<Message>) => [
    h.circle.attr("cx", "12").attr("cy", "12").attr("r", "10"),
    h.path.attr("d", "M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"),
    h.path.attr("d", "M12 18V6"),
  ],
  activity: <Message>(h: H<Message>) => [
    h.path.attr(
      "d",
      "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
    ),
  ],
  route: <Message>(h: H<Message>) => [
    h.circle.attr("cx", "6").attr("cy", "19").attr("r", "3"),
    h.path.attr("d", "M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"),
    h.circle.attr("cx", "18").attr("cy", "5").attr("r", "3"),
  ],
  "panel-left": <Message>(h: H<Message>) => [
    h.rect
      .attr("width", "18")
      .attr("height", "18")
      .attr("x", "3")
      .attr("y", "3")
      .attr("rx", "2"),
    h.path.attr("d", "M9 3v18"),
  ],
  menu: <Message>(h: H<Message>) => [
    h.line.attr("x1", "4").attr("x2", "20").attr("y1", "12").attr("y2", "12"),
    h.line.attr("x1", "4").attr("x2", "20").attr("y1", "6").attr("y2", "6"),
    h.line.attr("x1", "4").attr("x2", "20").attr("y1", "18").attr("y2", "18"),
  ],
  x: <Message>(h: H<Message>) => [
    h.path.attr("d", "M18 6 6 18"),
    h.path.attr("d", "m6 6 12 12"),
  ],
  "chevron-left": <Message>(h: H<Message>) => [
    h.path.attr("d", "m15 18-6-6 6-6"),
  ],
  "chevron-right": <Message>(h: H<Message>) => [
    h.path.attr("d", "m9 18 6-6-6-6"),
  ],
  "chevron-down": <Message>(h: H<Message>) => [
    h.path.attr("d", "m6 9 6 6 6-6"),
  ],
  "calendar-days": <Message>(h: H<Message>) => [
    h.path.attr("d", "M8 2v4"),
    h.path.attr("d", "M16 2v4"),
    h.rect
      .attr("width", "18")
      .attr("height", "18")
      .attr("x", "3")
      .attr("y", "4")
      .attr("rx", "2"),
    h.path.attr("d", "M3 10h18"),
    h.path.attr("d", "M8 14h.01"),
    h.path.attr("d", "M12 14h.01"),
    h.path.attr("d", "M16 14h.01"),
    h.path.attr("d", "M8 18h.01"),
    h.path.attr("d", "M12 18h.01"),
    h.path.attr("d", "M16 18h.01"),
  ],
  "maximize-2": <Message>(h: H<Message>) => [
    h.polyline.attr("points", "15 3 21 3 21 9"),
    h.polyline.attr("points", "9 21 3 21 3 15"),
    h.line.attr("x1", "21").attr("x2", "14").attr("y1", "3").attr("y2", "10"),
    h.line.attr("x1", "3").attr("x2", "10").attr("y1", "21").attr("y2", "14"),
  ],
  "minimize-2": <Message>(h: H<Message>) => [
    h.polyline.attr("points", "4 14 10 14 10 20"),
    h.polyline.attr("points", "20 10 14 10 14 4"),
    h.line.attr("x1", "14").attr("x2", "21").attr("y1", "10").attr("y2", "3"),
    h.line.attr("x1", "3").attr("x2", "10").attr("y1", "21").attr("y2", "14"),
  ],
  plus: <Message>(h: H<Message>) => [
    h.path.attr("d", "M5 12h14"),
    h.path.attr("d", "M12 5v14"),
  ],
  copy: <Message>(h: H<Message>) => [
    h.rect
      .attr("x", "8")
      .attr("y", "8")
      .attr("width", "13")
      .attr("height", "13")
      .attr("rx", "2"),
    h.path.attr("d", "M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"),
  ],
  pencil: <Message>(h: H<Message>) => [
    h.path.attr(
      "d",
      "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
    ),
    h.path.attr("d", "m15 5 4 4"),
  ],
  "trash-2": <Message>(h: H<Message>) => [
    h.path.attr("d", "M3 6h18"),
    h.path.attr("d", "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"),
    h.path.attr("d", "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"),
    h.line.attr("x1", "10").attr("x2", "10").attr("y1", "11").attr("y2", "17"),
    h.line.attr("x1", "14").attr("x2", "14").attr("y1", "11").attr("y2", "17"),
  ],
  "arrow-up-right": <Message>(h: H<Message>) => [
    h.path.attr("d", "M7 7h10v10"),
    h.path.attr("d", "M7 17 17 7"),
  ],
  "arrow-up": <Message>(h: H<Message>) => [
    h.path.attr("d", "m5 12 7-7 7 7"),
    h.path.attr("d", "M12 19V5"),
  ],
  pin: <Message>(h: H<Message>) => [
    h.path.attr("d", "M12 17v5"),
    h.path.attr(
      "d",
      "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
    ),
  ],
  "pin-off": <Message>(h: H<Message>) => [
    h.path.attr("d", "M12 17v5"),
    h.path.attr("d", "M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"),
    h.path.attr("d", "m2 2 20 20"),
    h.path.attr(
      "d",
      "M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11",
    ),
  ],
  sun: <Message>(h: H<Message>) => [
    h.circle.attr("cx", "12").attr("cy", "12").attr("r", "4"),
    h.path.attr("d", "M12 2v2"),
    h.path.attr("d", "M12 20v2"),
    h.path.attr("d", "m4.93 4.93 1.41 1.41"),
    h.path.attr("d", "m17.66 17.66 1.41 1.41"),
    h.path.attr("d", "M2 12h2"),
    h.path.attr("d", "M20 12h2"),
    h.path.attr("d", "m6.34 17.66-1.41 1.41"),
    h.path.attr("d", "m19.07 4.93-1.41 1.41"),
  ],
  moon: <Message>(h: H<Message>) => [
    h.path.attr("d", "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"),
  ],
  monitor: <Message>(h: H<Message>) => [
    h.rect
      .attr("width", "20")
      .attr("height", "14")
      .attr("x", "2")
      .attr("y", "3")
      .attr("rx", "2"),
    h.line.attr("x1", "8").attr("x2", "16").attr("y1", "21").attr("y2", "21"),
    h.line.attr("x1", "12").attr("x2", "12").attr("y1", "17").attr("y2", "21"),
  ],
  check: <Message>(h: H<Message>) => [h.path.attr("d", "M20 6 9 17l-5-5")],
  "message-square": <Message>(h: H<Message>) => [
    h.path.attr(
      "d",
      "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
    ),
  ],
};

export type IconName = keyof typeof shapes;

export const icon = <Message>(h: H<Message>, name: IconName) =>
  h.svg
    .class("wb-icon")
    .attr("viewBox", "0 0 24 24")
    .attr("width", "16")
    .attr("height", "16")
    .attr("fill", "none")
    .attr("stroke", "currentColor")
    .attr("stroke-width", "2")
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round")
    .attr("aria-hidden", "true")
    .children(shapes[name](h));
