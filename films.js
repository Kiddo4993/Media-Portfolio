// Edit this file to change the words, order or categories.
// `id` matches the folder in media/.
// `shots` are the moments (in seconds) that make up its part of the ring. After
// changing them run: node tools/build_shots.mjs
// `see` says what each of those shots shows, in the same order.
// The two colours of the site live at the top of style.css.
window.FILMS = [
  { id: "ascend", title: "Ascend closing", kind: "Conference film", shots: [1, 6, 25, 50.5, 78.5, 90],
    see: "air air people crowd people air",
    text: "The film that closed the Ascend 2026 conference. Lecture halls, workshops and pitches, with drone passes over campus at dusk." },
  { id: "elevate", title: "Elevate closing", kind: "Conference film", shots: [8.6, 21, 37.4, 70.5, 112, 120],
    see: "people air people place air crowd",
    text: "Closing film for Elevate. Starts on a planning wall of sticky notes and follows the event through to the pitches." },
  { id: "slssmun-opening", title: "SLSSMUN opening", kind: "Conference film", shots: [0.4, 6, 14, 40, 46, 54],
    see: "place people people air people air",
    text: "Opening film for SLSSMUN. Two delegates walk in, the team gets ready, then the drone pulls back over the water." },
  { id: "slssmun-closing", title: "SLSSMUN closing", kind: "Conference film", shots: [3, 13.6, 40.6, 42.2, 45, 47.2],
    see: "place crowd people place crowd people",
    text: "The same conference once it got going: speeches, raised placards and everything between sessions." },
  { id: "caimun", feature: true, title: "CAIMUN closing", kind: "Conference film", shots: [1.5, 4.6, 8.6, 17, 25, 107.4],
    see: "place place people people air air",
    text: "Closing film for CAIMUN at the Sheraton Wall Centre in Vancouver, from the lights outside at night to the committee rooms." },
  { id: "deadbolt", title: "Deadbolt", kind: "Short film", shots: [1.2, 2.8, 16.4, 43.3, 46.2, 63.3],
    see: "detail people people detail people detail",
    text: "A short film made with three friends. One locked door, one set of keys and a chase down the hall." },
  { id: "grade-10", title: "Grade 10 social", kind: "Event film", shots: [0.6, 4.8, 14.5, 25.9, 32, 34.6],
    see: "crowd people people crowd crowd crowd",
    text: "One night under string lights, shot in the crowd and from the balcony above it." },
];

// Names used by the "All films" button. A new kind or `see` word needs a line here.
window.KINDS = { "Conference film": "Conferences", "Event film": "Events", "Short film": "Short films" };
window.SEES = { air: "From the air", people: "People", crowd: "Crowds", place: "Places", detail: "Details" };

window.LINKS = {
  email: "dylanduancanada@gmail.com",
  instagram: "https://www.instagram.com/dd.filmz/",
};
