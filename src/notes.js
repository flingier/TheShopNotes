export const channel = {
  name: "The Shop Notes",
  handle: "@TheShopNotes",
  url: "https://www.youtube.com/@TheShopNotes",
  subscribeUrl: "https://www.youtube.com/@TheShopNotes?sub_confirmation=1",
  mark: "Engineering & making",
  line: ["It flies", "It drives", "It floats"],
  invite: "Let's engineer it and build it.",
};

export const notes = [
  {
    number: "001",
    title: "Intro",
    youtubeId: "DiGZ_WjgwuQ",
    length: "11 sec",
    summary: "The channel opens.",
  },
];

// Shown when the bench request fails or storage has no preview or public projects.
// Titles, descriptions, and drawings match the one-time database seed.
export const benchProjects = [
  {
    id: "ekranoplan",
    title: "Ekranoplan",
    description:
      "A 1.5 m wingspan radio-controlled ekranoplan. Stepped hull, wingtip floats, twin rear ducted fans, and a T-tail.",
    status: "preview",
    image: {
      src: "/bench/ekranoplan.webp",
      width: 1280,
      height: 720,
      alt: "Technical render of a white and orange radio-controlled ekranoplan with a stepped hull, wingtip floats, twin rear ducted fans, and a T-tail on a light blueprint grid.",
    },
  },
  {
    id: "high-pivot-mountain-bike",
    title: "High-pivot mountain bike",
    description:
      "A full-suspension enduro mountain bike with a high main pivot and an idler pulley.",
    status: "preview",
    image: {
      src: "/bench/high-pivot-mountain-bike.webp",
      width: 1280,
      height: 720,
      alt: "Technical render of a white and orange high-pivot full-suspension enduro mountain bike with an idler pulley on a light blueprint grid.",
    },
  },
  {
    id: "jetboard",
    title: "Jetboard",
    description: "A motorized electric jetboard, a jet-powered surfboard.",
    status: "preview",
    image: {
      src: "/bench/jetboard.webp",
      width: 1280,
      height: 720,
      alt: "Technical render of a white, orange, and carbon-grey motorized jetboard with a deck handle and rear jet on a light blueprint grid.",
    },
  },
  {
    id: "lawn-robot",
    title: "Lawn robot",
    description: "A tracked robotic lawn mower with a large front mower deck.",
    status: "preview",
    image: {
      src: "/bench/lawn-robot.webp",
      width: 1280,
      height: 720,
      alt: "Technical render of a white and orange tracked robotic lawn mower with a large front mower deck on a light blueprint grid.",
    },
  },
];
