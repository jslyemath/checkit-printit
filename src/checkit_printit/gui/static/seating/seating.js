"use strict";

/* The seating view: a canvas application that happens to be embedded in
 * checkit-printit.
 *
 * Its own file and its own stylesheet from the start, because Seating
 * and Up Next are to become an application of their own. If every
 * control already lives in here, that move is deleting the host's
 * header rather than rebuilding a UI. Specified in
 * ../../../../../DESIGN.md, section 12.12.
 *
 * Loaded after app.js and leans on exactly two of its globals, `api`
 * and `toast`. Keep it that way.
 */

// ---------------------------------------------------------------- state --

let seatingState = null;         // what the server last sent
let seatingRoom = null;          // the copy being edited, written on Save
let seatingSection = 0;
let seatingZoom = null;          // null means "fit"
/* How far the room has been dragged from where "fit" would put it, in
   screen pixels. The other half of the camera: `seatingZoom` is how
   close you are standing and this is where you are standing. Screen
   pixels rather than room units so that a drag of 10px moves the room
   10px whatever the zoom -- the room follows the hand exactly. */
let pan = { x: 0, y: 0 };
let seatingMode = "people";
/* What to go back to when projector mode is switched off. There
   is no View mode any more -- projecting *is* the read-only
   state, and leaving it should put you back where you were
   rather than somewhere neutral. */
let modeBefore = "people";

/* What is selected: `{kind: "group", id}` or `{kind: "shape", id}`, or
   null. Everything in the strip hangs off this -- it is the backbone,
   not a feature, which is why it exists before the things that read it. */
let selected = null;

/* A name in hand, for click-then-click: `{who, seat}`, with `seat` null
   when it came off the unseated rail. */
let picked = null;

/* Where everything landed, rebuilt by `drawRoom`. A drag starts from an
   element and has to reason in room coordinates. */
let drawn = { shapes: {}, cards: {}, seats: [], labels: [], box: null };

/* What is drawn, as opposed to what is true. These are the viewer's
   preferences, not the room's, so they live here and not in
   `seatingRoom` -- put in the document they would make "hide the
   version letters for a minute" an unsaved change, and the Save button
   would appear for having looked at something differently. */
let showSlots = true;            // the seat letter, A clockwise from NW
let showVersions = false;        // the print version, in a circle
/* What the seat-letter switch was set to before Printing turned it
   off. Printing is about versions, so seat letters go out of the way
   on arrival -- but a switch the app flipped is a switch the app has
   to put back, or leaving the mode quietly changes a setting the
   instructor chose. */
let slotsBefore = null;
let showLabels = true;

/* Up Next is a way of showing the room, not a way of editing it, so
   it is a switch that sits across whatever mode you are in rather than
   a sixth mode. It was in the rail, which made the rail dishonest: the
   test for belonging there is whether it changes what a click on the
   canvas means, and this does not.

   Three things to walk through, and the walk is a *line* rather than a
   draw from a hat. Stepping back has to show who you just had, and the
   count has to say how far through you are; both of those want an
   order that exists before you start rather than one made a name at a
   time. The line is still shuffled for people, so it is not the
   seating chart read aloud. */
let upnext = false;
let upnextKind = "person";          // person | group | rep

/* Where each walk has got to, keyed by section and by kind.

   One position between them would not do. Moving from people to
   groups and back started the people walk again from the top, and
   moving between the three during a lesson is the whole point of
   having three. Each keeps its own line and its own place in it.

   Keyed by section as well, because a position counted against one
   roomful of people means nothing in the other room -- and because
   the alternative, throwing the walk away when you switch rooms,
   loses it for the room you came back to as well. */
const upnextWalks = new Map();

const UPNEXT_KINDS = [
  { value: "person", icon: "people", label: "One at a time",
    why: "One student at a time, in a shuffled order." },
  { value: "group", icon: "groups", label: "A group at a time",
    why: "A whole group at a time, in a shuffled order." },
  { value: "rep", icon: "letters", label: "One from each group",
    why: "One student from every group at once, by version letter, "
      + "the letters in a shuffled order. A group with fewer seats "
      + "than there are letters comes round again from its first." },
];


/* Which seat is in hand in Seats mode. Its own thing rather than part
   of `selected`, because a seat is always a seat *of* a group: the
   group stays selected while one of its seats is being moved. */
let selectedChair = null;

/* Whether the furniture column is unrolled. Shut on every other
   click, because it is a thing you reach for once and then stop
   needing. */
let paletteOpen = false;

/* Whether the furled rail is showing its list. Module state rather
   than a class read off the DOM, because every re-render rebuilds the
   buttons and a menu you opened must not close because a desk moved. */
let railOpen = false;
let saveOpen = false;
let huesOpen = false;
let huesFor = null;              // whose swatches are built, by group id
let bgOpen = false;

/* Several things chosen at once. Groups in Groups mode and seats in
   Seats mode -- never a mix, because a band drawn across two tables
   has no honest answer to "did you mean six seats or two groups" and
   guessing is what makes a tool feel unreliable. The mode has
   already answered it. */
let banded = [];                 // ids, of whatever the mode selects
/* Held down, so the canvas pans instead of selecting. The convention
   everywhere -- Figma, Illustrator, Excalidraw, Miro -- is the space
   bar, not a modifier: shift means "add to the selection" and
   ctrl/cmd means "duplicate" in most of the same applications, so
   either would be saying something else. */
let spaceDown = false;
//: Whether the pointer is over the canvas. The pan key is a question
//: about the pointer, not about what has keyboard focus.
let pointerOnPaper = false;
//: True only while a group label is being moved. The nine anchor
//: dots are that gesture's feedback and nothing else's, and the
//: resize handles stand down while it runs.
let placingLabel = false;

/* How the stack is ordered: group by group, or seat by seat.

   On the section, not in this file. It changes what comes out of the
   printer, so it belongs in the room that gets printed -- and one
   class may want a pile per table while the next is handed out on a
   walk round, which a single setting across the window could not
   say. `printBy()` reads it; `setPrintBy` writes it.

   The only thing Printing needs chosen in advance. Order and Versions
   were going to be submodes with this underneath them, which wanted a
   second rail above the first, and a second rail is the one thing no
   canvas application has: Illustrator changes the contents of its
   options bar, Figma of its properties panel, Excalidraw and tldraw
   of their one island. One contextual surface that changes, never a
   new surface that appears.

   Dropping the submodes went further. Every other mode here decides
   what a click means by *what you click* -- Groups has no
   move/resize/rotate selector, the grips are the selector. So
   Printing draws the order numbers and the version circles together
   and a click on a number edits a number while a click on a version
   picks up a version. Nothing is left that needs choosing except
   this, and this is a property of the plan rather than of the
   moment. */
function printBy() {
  const section = currentSection();
  return (section && section.print_by) || "group";
}

function setPrintBy(value) {
  const section = currentSection();
  if (!section) return;
  if (value === "group") delete section.print_by;   // the default
  else section.print_by = value;
}

/* Numbering by clicking, while it is happening.

   A quasimode in Raskin's sense: a state you are held in only while
   you are doing the thing, that ends by itself when the thing is
   done. Not a mode -- nothing here persists, there is no button left
   lit afterwards, and escaping puts the room back exactly. */
let numbering = null;            // null, or { taken: [ids...] }
/* The walk, while one is being drawn. `on` is true only between a
   press and a release: the path is a sequence of strokes, not one
   stroke, because an instructor walking a room lifts the pen to skip
   the aisle and does not want a line drawn across it. */
let walking = null;              // null, or { on: bool, strokes: [[[x,y]..]] }

// ------------------------------------------------------------ constants --

const GRID = 20;        // what a dragged desk snaps to, in room units
/* How far outside a card still counts as pointing at it.

   This was 90 -- most of a card's own width -- so a name nudged a few
   pixels was claimed by the chair at the next desk. A drop should
   land where the pointer is: inside the card, or a hair outside it so
   that aiming at the edge is not a miss. 14 is about a finger's worth
   of slack at full zoom and nothing like a neighbour away. */
const REACH = 14;
const CARD_W = 104;     // a name card, in room units. Matches `.seatcard`
const CARD_H = 54;      //   in seating.css, and room.SHAPES is spaced for it
const PAD = 26;         // breathing room around the drawn room, same units

/* How large a first name may be drawn, largest first; the card takes the
   first that fits. Measured rather than counted -- counting put the
   ceiling at 20 when a five-letter name fits at 32, and cannot tell
   "Bartholomew" from "Christopher": same eleven letters, 13px and 17px. */
//: A card in the unseated rail. Narrower than a chair's, because the
//: rail is a list of people waiting and not something anybody reads
//: from the back of the room. Matches `.pen .seatcard` in the CSS.
const PEN_CARD_W = 74;
//: and the largest its name is drawn at, since a short one would
//: otherwise take a size that is taller than the card.
const PEN_NAME = 13;
/* 26 at most (DESIGN 48.8, his ask): about what a six- or seven-letter
   name is drawn at. 32 put "Lil" twice the size of the class around it. */
const NAME_SIZES = [26, 23, 20, 17, 15, 13];
const NAME_SMALLEST = 11;
// A card's second line is never smaller than this (DESIGN 47.8): Apple's
// floor for the Mac. The first line less 3px reached 8px on a long name.
const NAME_SECOND_SMALLEST = 10;

/* A group owns a hue, and three shades are derived from it, each with a
   job: the table recedes, the card lifts off the table, the pill is the
   one saturated thing. These are the hues on offer -- far enough apart
   to tell at a glance, and never the only carrier of meaning, because
   the pill still says which table it is. */
const HUES = [255, 150, 35, 330, 285, 95, 195, 15, 70];

/* The nine places a label can sit on a desk, as fractions of the
   shape's own box. Eight around the perimeter and the middle, the same
   nine for every shape -- a hexagon's corners are not where a label
   wants to be, and a rule that is the same everywhere is one a person
   can learn once.

   The pill's centre goes exactly on the point, so a perimeter anchor
   straddles the edge. That reads as deliberate, where fully outside
   reads as adrift and fully inside covers the furniture. */
const ANCHORS = {
  nw: [-0.5, -0.5], n: [0, -0.5], ne: [0.5, -0.5],
  w: [-0.5, 0], c: [0, 0], e: [0.5, 0],
  sw: [-0.5, 0.5], s: [0, 0.5], se: [0.5, 0.5],
};

const ICON = {
  people: "M5.5 20a6.5 6.5 0 0 1 13 0|O12,8,3.4",
  /* A push pin driven in at an angle, solid, pointing down-left.

     Three filled quads that meet: the flat head, the barrel, and the
     needle, all built on one 45-degree axis so they line up exactly.
     The head's inner face is where the barrel's base sits, so the two
     join without a seam.

     A map pin was the first try and is the wrong object -- a teardrop
     means "a place on a map", and this means "fixed down". Drawn
     rather than borrowed, so the weight matches the rest of the set. */
  /* A push pin driven in at an angle, solid, point to the lower left.

     Three filled parts on one 45-degree axis, with the proportions a
     real tack has rather than the ones that are easy to draw: a big
     round head, a broad body about a third longer than the head, and
     a needle longer than either and very thin. The first attempt made
     the head a thin bar and the needle a stub, which read as an arrow
     or a trowel -- the head has to be the heaviest thing in the glyph
     or the eye does not find the tack in it.

     A circle for the head was the second attempt and read as a
     lollipop: a disc is as long as it is wide, and a tack's cap is a
     *flat* thing seen nearly edge on -- wide across the axis, short
     along it. Short and wide is what makes it a cap rather than a
     ball -- a circle was tried twice and is a lollipop both times,
     because a disc is as long as it is wide and a cap is not.

     Four quads on one axis: cap, waist, body, needle. The waist is
     what the first attempts were missing; without it the cap and the
     body merge into one diamond and the thing reads as a trowel. The
     cap is wider than the body is at its widest, which is what keeps
     the eye going to the head rather than the middle. */
  pin: "M16.46 15.46 L8.54 7.54 L12.43 5.07 L18.93 11.57 Z"
    + "|M12.78 13.90 L10.10 11.22 L11.16 10.16 L13.84 12.84 Z"
    + "|M9.25 18.15 L5.85 14.75 L8.47 9.59 L14.41 15.53 Z"
    + "|M2.6 21.4 L8.22 17.12 L6.88 15.78 Z",
  /* A disc half filled: the background. The circle is stroked like
     every other icon here and the half is filled, which the DSL
     cannot say -- so the fill is a CSS rule on `#seat-bg svg path`.
     The usual glyph for "how light is this surface". */
  backdrop: "O12,12,8.2|M12 3.8a8.2 8.2 0 0 1 0 16.4z",
  // A person with a plus. Adding one is roster work, so this row
  // leads out of the canvas rather than doing something on it.
  personadd: "M3.5 20a5.5 5.5 0 0 1 11 0|O9,8,3.2|M17 13.5v5|M14.5 16h5",
  /* Two table edges, and a fat arrow between them.

     The first pair put a bar down the middle with two thin arrows
     either side, which at 17px is five grey marks and no shape. The
     edges are brackets now -- `]` and `[`, which is what the end of
     a table looks like from above -- and there is one arrow each
     side, short and thick enough to read as a direction. */
  /* Two table ends and a solid arrow laid over each.

     The ends are brackets with the corner radius the desks actually
     have, drawn as a path so the curve is in the geometry rather
     than in a fat stroke. Each end is broken where its arrow
     crosses it -- a short gap, so the arrow reads as a separate
     solid object on top rather than as part of the outline.

     The arrows are filled triangles, which is the only way a
     direction survives at 17px; two thin chevrons were a smudge. */
  merge: "M8 4.6H6.5a2.4 2.4 0 0 0-2.4 2.4v2.6|M4.1 14.4V17a2.4 2.4 0"
    + " 0 0 2.4 2.4H8|M16 4.6h1.5a2.4 2.4 0 0 1 2.4 2.4v2.6"
    + "|M19.9 14.4V17a2.4 2.4 0 0 1-2.4 2.4H16"
    + "|FM2.6 8.4L8.2 12L2.6 15.6Z|FM21.4 8.4L15.8 12L21.4 15.6Z",
  split: "M8 4.6H6.5a2.4 2.4 0 0 0-2.4 2.4v2.6|M4.1 14.4V17a2.4 2.4 0"
    + " 0 0 2.4 2.4H8|M16 4.6h1.5a2.4 2.4 0 0 1 2.4 2.4v2.6"
    + "|M19.9 14.4V17a2.4 2.4 0 0 1-2.4 2.4H16"
    + "|FM8.2 8.4L2.6 12L8.2 15.6Z|FM15.8 8.4L21.4 12L15.8 15.6Z",
  // Three dots: the overflow menu, which is what this corner is in
  // the modes that open a list rather than add a thing. Vertical,
  // which is also the direction the list unrolls.
  more: "O12,5,1.7|O12,12,1.7|O12,19,1.7",
  /* Zoom out, zoom in, and the round button's add. Typed characters
     until DESIGN 48.5: a font's minus and plus are thinner than an
     icon's line, and sat beside the fullscreen corners looking it. */
  minus: "M5 12h14",
  plus: "M5 12h14|M12 5v14",
  // A die. The shuffle needed a glyph that is not the swap arrows,
  // which already mean "by group or by seat" one drawer over.
  /* A five-pip face. The pips are zero-length strokes rather than
     circles: everything in this set is drawn with a round-capped
     stroke and no fill, so a small `O` comes out a ring, and five
     rings at this size are mush. A segment of nothing with a round
     cap is a dot of exactly the stroke width. */
  /* Drawn at 17 of the 24 rather than 20: a square is the heaviest
     shape there is at a given size, so a die sized like the other
     glyphs outweighs them. */
  dice: "R3.5,3.5,17,17,3.6|M7.5 7.5h.6|M15.9 7.5h.6|M11.7 11.7h.6"
    + "|M7.5 15.9h.6|M15.9 15.9h.6",
  /* A chair with an arrow going in, and one with an arrow coming out.
     The chair is the same object both times and only the arrow turns,
     so the pair reads as one idea with a direction. */
  /* The chair, with an arrow over its top right corner: into it to
     seat, out of it to unseat. Diagonal rather than level, so the
     arrow sits in the corner the chair leaves empty instead of
     pushing the chair over to make room beside it. */
  seatall: "R5,8,10,5.5,1.7|R3,14.5,14,2.6,1.3|M5.5 21v-3.9"
    + "|M14.5 21v-3.9|M21.8 2.2L17 7|M17 4.2V7h2.8",
  unseatall: "R5,8,10,5.5,1.7|R3,14.5,14,2.6,1.3|M5.5 21v-3.9"
    + "|M14.5 21v-3.9|M17 7L21.8 2.2|M19 2.2h2.8v2.8",
  groups: "R3,4,18,7,1.5|R3,14,8,6,1.5|R14,14,7,6,1.5",
  upnext: "M20.5 4.5h-17A1.5 1.5 0 0 0 2 6v9a1.5 1.5 0 0 0 1.5 1.5H7v4"
    + "l5-4h8.5a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5z",
  /* Four corners, rounded like every other icon here and inside the
     same box (DESIGN 48.5). Square L's to the very edge read bigger
     and heavier than their neighbours. */
  grow: "M8.5 4H6a2 2 0 0 0-2 2v2.5|M15.5 4H18a2 2 0 0 1 2 2v2.5"
    + "|M8.5 20H6a2 2 0 0 1-2-2v-2.5|M15.5 20H18a2 2 0 0 0 2-2v-2.5",
  // Two ways round: the button says which one is in force and
  // turning it is what the arrows are for.
  swapby: "M4 8h13l-3-3M20 16H7l3 3",
  /* A floppy. Thirty years after anybody last held one, still the
     only picture of "write this down" that nobody has to be taught.

     The "all" variants put a second sheet behind the same glyph --
     one mark meaning "more than one document", used identically for
     both, so the pairs read as pairs. Eclipse and Visual Studio both
     ship a separate stacked graphic for Save All rather than
     repeating the plain one.

     Discarding is drawn as a back-arrow, NOT a bin. A trash can says
     the room is being thrown away, when what is being thrown away is
     an edit -- KDE, Wikimedia and Neo4j have all had the same
     ambiguity reported against bins used this way. It is an open
     arrow rather than a closed circle, because a closed circular
     arrow reads as "refresh". */
  /* Rounded, like the rest (DESIGN 48.5): it was the one square
     body in the set. The "all" twin is the same floppy, smaller, with
     the sheet behind that revert-all wears too. */
  save: "M6 4h9.2a2 2 0 0 1 1.4.6l2.8 2.8a2 2 0 0 1 .6 1.4V18a2 2 0 0 1-2 2H6"
    + "a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z|M8 4v3.5a1 1 0 0 0 1 1h5.5a1 1 0 0 0 1-1V4"
    + "|M16.5 20v-5a1 1 0 0 0-1-1h-7a1 1 0 0 0-1 1v5",
  saveall: "M9.5 8H17l3 3v7.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 8 18.5v-9"
    + "A1.5 1.5 0 0 1 9.5 8z|M10.5 8v2.2a.8.8 0 0 0 .8.8h3.4a.8.8 0 0 0 .8-.8V8"
    + "|M17.5 20v-3.2a.8.8 0 0 0-.8-.8h-5.4a.8.8 0 0 0-.8.8V20"
    + "|M4.5 16V5.5a1.5 1.5 0 0 1 1.5-1.5h7.5",
  revert: "M4.5 11.5h9a5.5 5.5 0 1 1-5.5 5.5"
    + "|M4.5 11.5l4-4M4.5 11.5l4 4",
  revertall: "M7.5 13h7.5a4.5 4.5 0 1 1-4.5 4.5|M7.5 13l3.3-3.3M7.5 13l3.3 3.3"
    + "|M4.5 16V5.5a1.5 1.5 0 0 1 1.5-1.5h7.5",
  /* A pointer, for the thing you do with one. The printer had been
     here, which is Printing's own glyph in the rail -- a mode's
     picture standing in for one action inside it says both are the
     same thing. */
  pointer: "M6 3.5l13 7.4-5.6 1.6-2.1 5.6z|M12.4 14.2l4.3 5.6",
  /* How many versions: a row of them. The card-with-an-A was the
     *seat letter* glyph borrowed from the other modes, which is the
     one letter on a seat this menu has nothing to do with. */
  howmany: "O5.5,12,2.6|O12,12,2.6|O18.5,12,2.6",
  // A route traced across the room.
  path: "M4 19c0-5 4-5 8-5s8 0 8-5|O4,19,2.1|O20,9,2.1",
  /* One big A on a card, and a label pill: each icon is a small
     picture of the thing it turns on. A and B side by side said
     "these differ" more precisely, and looked like two bugs on a
     windscreen -- at 22px there is room for one letterform drawn
     properly or two drawn badly. */
  letters: "R3,5.5,18,13,2.5|M8.1 15.6l3.9-8.1 3.9 8.1M9.6 12.6h4.8",
  tag: "M2 12a5 5 0 0 1 5-5h10a5 5 0 0 1 0 10H7a5 5 0 0 1-5-5z"
    + "|M7.5 12h9",
  projector: "R2,7,14,10,2|M16 11l5-3v8l-5-3z|O9,12,2.4",
  shrink: "M8.5 4v2.5a2 2 0 0 1-2 2H4|M20 8.5h-2.5a2 2 0 0 1-2-2V4"
    + "|M4 15.5h2.5a2 2 0 0 1 2 2V20|M15.5 20v-2.5a2 2 0 0 1 2-2H20",
  trash: "M4 7h16|M10 11.5v6M14 11.5v6"
    + "|M6.2 7l.9 12.1A2 2 0 0 0 9.1 21h5.8a2 2 0 0 0 2-1.9L17.8 7"
    + "|M9.2 7V5.2A1.2 1.2 0 0 1 10.4 4h3.2a1.2 1.2 0 0 1 1.2 1.2V7",
  /* A letter on a card is a seat letter; a letter in a circle is a
     print version. Same letter, two different things about a seat, so
     they are the same glyph in two different containers rather than
     two unrelated pictures. */
  vletters: "O12,12,9.3|M8.9 16.3l3.1-8 3.1 8M10.1 13.9h3.8",
  /* One chair, front on. The seat is its own bar rather than a line
     across the back: drawn as a line the two shapes merge into a box
     with a stroke through it, which at 15px read as an H. */
  chair: "R7.5,2.5,9,7,2|R4,11,16,3.2,1.6|M7 21v-6.8M17 21v-6.8",
  /* A printer: the sheet going in, the body, the sheet coming out.
     Redrawn to match the navigation rail's, which reads better at
     this size -- the body is a single outline rather than a filled
     slab, so the two sheets stay legible against it. */
  printer: "M7.2 9.4V4.2h9.6v5.2|M7.2 17.8H5.6a1.6 1.6 0 0 1-1.6-1.6v-4.8"
    + "a1.6 1.6 0 0 1 1.6-1.6h12.8a1.6 1.6 0 0 1 1.6 1.6v4.8"
    + "a1.6 1.6 0 0 1-1.6 1.6H17|M7.2 14.2h9.6v5.6H7.2z",
  // Points the way the menu opens.
  chev: "M6 14.5l6-6 6 6",
  back: "M14.5 5l-6 7 6 7",
  fwd: "M9.5 5l6 7-6 7",
  // One card in front of another: the picture of making a second one.
  copy: "R8,8,13,13,2.5|M16 5V4.5A2.5 2.5 0 0 0 13.5 2h-9A2.5 2.5 0 0 0 2"
    + " 4.5v9A2.5 2.5 0 0 0 4.5 16H5",
};

/* Modes only. Shuffle is an action and lives in the menu: an action
   among modes is a category error, and the test that keeps the rail
   honest is whether it changes what a click on the canvas means. */
const MODES = [
  { value: "people", label: "People", icon: "people",
    why: "Click a name then a chair, or drag it. Landing on somebody "
      + "swaps the two; the version letters stay with the chairs, so "
      + "neighbours still differ afterwards." },
  { value: "groups", label: "Groups", icon: "groups",
    why: "Add, move, resize and turn the furniture. Arrows nudge the "
      + "one you click by " + GRID + ", shift+arrows by 1." },
  { value: "seats", label: "Seats", icon: "chair",
    why: "Move the seats on a group, add one, take one away — and drag "
      + "a seat onto another group to move it there. Arrows nudge the "
      + "one you click by " + GRID + ", shift+arrows by 1." },
  { value: "printing", label: "Printing", icon: "printer",
    why: "What goes on the paper and what order it comes out in: "
      + "which version each seat gets, and the sequence the stack is "
      + "printed in." },
];
const BUILT = new Set(["people", "groups", "seats", "printing"]);

// --------------------------------------------------------------- helpers --

function svgIcon(spec) {
  /* A tiny path language, so an icon is one string in `ICON` rather
     than six lines of createElementNS at each use. `Ox,y,r` is a
     circle, `Rx,y,w,h,r` a rounded rect, `F` followed by path data a
     *filled* path, and anything else a stroked path.

     The filled case earns itself on the merge and split glyphs: an
     arrowhead has to be solid to read as a direction at 17px, and
     the rest of the same glyph has to stay line art to match every
     other icon here. One part of one icon cannot be styled from the
     stylesheet, because the parts have no names. */
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const part of spec.split("|")) {
    let node;
    if (part.startsWith("O")) {
      const [cx, cy, r] = part.slice(1).split(",");
      node = document.createElementNS(NS, "circle");
      node.setAttribute("cx", cx);
      node.setAttribute("cy", cy);
      node.setAttribute("r", r);
    } else if (part.startsWith("R")) {
      const [x, y, w, h, r] = part.slice(1).split(",");
      node = document.createElementNS(NS, "rect");
      node.setAttribute("x", x);
      node.setAttribute("y", y);
      node.setAttribute("width", w);
      node.setAttribute("height", h);
      node.setAttribute("rx", r);
    } else if (part.startsWith("F")) {
      node = document.createElementNS(NS, "path");
      node.setAttribute("d", part.slice(1));
      /* Style, not attribute. Every rule that paints these icons
         sets `fill: none` on the `svg`, and a presentation
         attribute on a child loses to an inherited style -- so the
         filled parts came out invisible. An inline style on the
         child wins. */
      node.style.fill = "currentColor";
      node.style.stroke = "none";
    } else {
      node = document.createElementNS(NS, "path");
      node.setAttribute("d", part);
    }
    svg.appendChild(node);
  }
  return svg;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function seatingCanvas() { return document.getElementById("canvas"); }
function seatingPaper() { return document.querySelector("#view-seating .paper"); }
function seatingPen() { return document.getElementById("seat-pen"); }

function currentSection() {
  const sections = (seatingRoom && seatingRoom.sections) || [];
  if (!sections.length) return null;
  return sections[Math.min(seatingSection, sections.length - 1)];
}

function cardPosition(shape, seat) {
  /* A card is placed on the canvas, not inside its shape: a seat anchor
     is an offset from the shape's centre, and a dragged seat has to be
     able to leave the shape it started on. */
  return [shape.at[0] + seat.at[0], shape.at[1] + seat.at[1]];
}

/* The shapes that are not a rectangle or an ellipse, as fractions of
   the box they fill.

   They used to be `clip-path: polygon(...)`, which cannot carry a
   border -- so each was two clipped layers, the lower one the edge
   colour showing through as an outline -- and cannot round a corner
   at all. Drawn as an SVG polygon instead, one layer with a real
   stroke, and `stroke-linejoin: round` rounds every corner for free.
   The stroke scales with the room because the canvas is scaled by a
   transform, exactly as the rectangles' borders do. */
const POLYGONS = {
  hex: [[.25, 0], [.75, 0], [1, .5], [.75, 1], [.25, 1], [0, .5]],
  trapezoid: [[.14, 0], [.86, 0], [1, 1], [0, 1]],
  triangle: [[.5, 0], [1, 1], [0, 1]],
};

//: The rectangles' corner and edge, so the polygons can match them.
//: Both are read from `.shape.rect` and `.shape` in the stylesheet,
//: and both have to be changed in the two places together.
const SHAPE_R = 14;
const SHAPE_EDGE = 2.5;

function roundedPath(points, r) {
  /* A polygon with its corners rounded in the geometry.

     The first version rounded them with `stroke-linejoin: round` on a
     fat stroke, which is cheap and wrong: a round join's radius is
     half the stroke width, so matching the rectangles' 14 would have
     meant a 28-wide edge. Corner and thickness have to be separate,
     which means cutting the corner in the path.

     How far back to cut depends on the angle. A fixed cut rounds a
     sharp corner far less than a blunt one, so the tangent length is
     `r / tan(theta/2)` -- the real one for a circle of radius r
     tucked into that corner -- clamped to half of each edge so a
     short side cannot be cut away twice.

     A quadratic through the vertex rather than an arc: at a corner
     this size the two are a fraction of a pixel apart, and a Bezier
     has no sweep flag to get backwards. */
  const n = points.length;
  let d = "";
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const leg = (a, b) => {
      const dx = a[0] - b[0], dy = a[1] - b[1];
      const len = Math.hypot(dx, dy) || 1;
      return { u: [dx / len, dy / len], len: len };
    };
    const back = leg(prev, cur), on = leg(next, cur);
    const dot = back.u[0] * on.u[0] + back.u[1] * on.u[1];
    const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
    let t = r / Math.tan(Math.max(theta, 0.001) / 2);
    t = Math.min(t, back.len / 2, on.len / 2);
    const p1 = [cur[0] + back.u[0] * t, cur[1] + back.u[1] * t];
    const p2 = [cur[0] + on.u[0] * t, cur[1] + on.u[1] * t];
    const at = p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
    d += (i ? "L" : "M") + at(p1) + "Q" + at(cur) + " " + at(p2);
  }
  return d + "Z";
}

//: The longest side of a palette tile, in pixels. Sized to fill the
//: drawer, which is a mode rail wide: naming the shapes as well was
//: tried and the names clipped at four characters, and a silhouette
//: with a tooltip says more than "trapezo" does.
const TILE_SPAN = 34;

function shapeSilhouette(spec, span) {
  /* The same outline the canvas draws, at whatever size is asked
     for. The palette used to draw its own: a solid grey blob with a
     `clip-path`, which meant the hexagon had square corners in the
     menu and round ones on the paper, and no outline in the menu
     while everything on the paper has one.

     One drawing, two sizes. The corner radius scales with the shape
     so a tile is a true miniature; the stroke does not, because a
     scaled 2.5 is invisible at 46px and the outline is most of what
     makes these read as furniture rather than as blobs. */
  const k = span / Math.max(spec.w, spec.h);
  const w = Math.max(16, spec.w * k), h = Math.max(16, spec.h * k);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${w.toFixed(1)} ${h.toFixed(1)}`);
  svg.setAttribute("width", w.toFixed(1));
  svg.setAttribute("height", h.toFixed(1));
  svg.setAttribute("aria-hidden", "true");
  const pad = 0.9;                       // half the tile's own stroke
  const points = POLYGONS[spec.css];
  let node;
  if (points) {
    node = document.createElementNS(NS, "path");
    const inset = (v, span2) => Math.min(Math.max(v * span2, pad),
                                         span2 - pad);
    node.setAttribute("d", roundedPath(
      points.map(([x, y]) => [inset(x, w), inset(y, h)]), SHAPE_R * k));
  } else if (spec.css === "circle") {
    node = document.createElementNS(NS, "ellipse");
    node.setAttribute("cx", w / 2);
    node.setAttribute("cy", h / 2);
    node.setAttribute("rx", w / 2 - pad);
    node.setAttribute("ry", h / 2 - pad);
  } else {
    node = document.createElementNS(NS, "rect");
    node.setAttribute("x", pad);
    node.setAttribute("y", pad);
    node.setAttribute("width", w - pad * 2);
    node.setAttribute("height", h - pad * 2);
    node.setAttribute("rx", Math.min(SHAPE_R * k, Math.min(w, h) / 2 - pad));
  }
  svg.appendChild(node);
  return { svg: svg, w: w, h: h };
}

function polygonInto(box, kind, w, h) {
  const points = POLYGONS[kind];
  if (!points) return false;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  // Half the edge in from the box, so the outline sits inside it the
  // way a `border-box` border does on the rectangles.
  const pad = SHAPE_EDGE / 2;
  const inset = (v, span) =>
    Math.min(Math.max(v * span, pad), span - pad);
  path.setAttribute("d", roundedPath(
    points.map(([x, y]) => [inset(x, w), inset(y, h)]), SHAPE_R));
  path.setAttribute("stroke-width", SHAPE_EDGE);
  svg.appendChild(path);
  box.appendChild(svg);
  return true;
}

function shapeSize(shape) {
  /* A desk's own size if it has been dragged to one, otherwise the
     kind's. Stored on the shape rather than invented as a new kind,
     so "table, 3 across" and a widened 2x2 are the same thing in the
     file as they are on screen. */
  const spec = seatingState.shapes[shape.kind] || { w: 120, h: 80 };
  return [Math.round(shape.w || spec.w), Math.round(shape.h || spec.h)];
}

function spin(dx, dy, deg) {
  if (!deg) return [dx, dy];
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [dx * c - dy * s, dx * s + dy * c];
}

/* Rotating a desk turns its chairs with it, and the way that is stored
   is by turning the offsets themselves rather than by remembering an
   angle and applying it everywhere afterwards.

   It means `room.seats_of`, the neighbour distances, the version
   coloring and `seating.toml` need to know nothing about rotation: a
   chair is where its offset says, as it always was. `angle` is kept
   only so the silhouette stays turned, and so a second rotation knows
   where it started. The cost is a rounding each time, which is why
   the offsets are rounded to whole units and not left to drift. */
function turnShape(shape, deg) {
  for (const seat of shape.seats || []) {
    const [x, y] = spin(seat.at[0], seat.at[1], deg);
    seat.at = [Math.round(x), Math.round(y)];
  }
  shape.angle = Math.round((((shape.angle || 0) + deg) % 360 + 360) % 360);
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function slotsOf(section, group, where) {
  /* A seat's letter, worked out from where the seat is rather than
     stored anywhere.

     Clockwise from the top left, A onward. Derived rather than kept,
     which is the whole reason this is cheap: "recalculate the letters
     when a seat has finished moving" needs no event and no bookkeeping
     if the letters were never written down. Every redraw is a
     recalculation.

     This is NOT the print version. They start out the same and the
     instructor may well leave them that way, but a seat letter says
     *which chair at this table* and a version says *which paper*, and
     wanting six distinct chairs and three papers is a reasonable thing
     to want. `seat.version` stays in the model; this is on top. */
  const ids = (group.seats || []).filter(id => where[id]);
  if (!ids.length) return {};
  const xs = ids.map(id => where[id][0]);
  const ys = ids.map(id => where[id][1]);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);

  /* A row, a column, or a ring, and they want different answers.
     Sorting a row of three by the angle round its own centre is
     nonsense -- the middle seat is *at* the centre and has no angle --
     and sorting a 2x2 left to right would letter it in reading order
     rather than clockwise. So: if the seats are within one card of a
     single line, order them along it; otherwise sweep. */
  let order;
  if (h < CARD_H) order = ids.slice().sort((a, b) => where[a][0] - where[b][0]);
  else if (w < CARD_W)
    order = ids.slice().sort((a, b) => where[a][1] - where[b][1]);
  else {
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    /* Clockwise from the top left seat -- the seat, not the bearing.

       Starting the sweep at a fixed -135 degrees is the obvious thing
       and it is wrong: the top left corner of a 2x2 sits at about
       -145, which is ten degrees *before* the start, so it wrapped the
       whole way round and lettered last. A 2x2 came out D A C B. The
       top left seat's own angle is the only start that cannot be just
       past the line, because the line is drawn through it. */
    const first = ids.reduce((a, b) =>
      (where[a][0] + where[a][1] <= where[b][0] + where[b][1] ? a : b));
    const base = Math.atan2(where[first][1] - cy, where[first][0] - cx);
    const round = id => {
      const a = Math.atan2(where[id][1] - cy, where[id][0] - cx) - base;
      return ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    };
    order = ids.slice().sort((a, b) => round(a) - round(b));
  }
  const out = {};
  order.forEach((id, i) => {
    out[id] = i < ALPHABET.length ? ALPHABET[i] : String(i + 1);
  });
  return out;
}

function groupsOf(section) { return (section && section.groups) || []; }

function groupOfSeat(section) {
  const out = {};
  for (const g of groupsOf(section))
    for (const id of g.seats || []) out[id] = g;
  return out;
}

function hueOf(section, group) {
  /* A group's own hue if it has chosen one, otherwise one off the
     palette by position -- so a room drawn before color existed comes
     up colored, with nothing migrated. */
  if (!group) return null;
  if (typeof group.hue === "number") return group.hue;
  const i = groupsOf(section).indexOf(group);
  return i < 0 ? null : HUES[i % HUES.length];
}

function contentBox(section) {
  /* The smallest box holding everything drawn, in room units.

     Not the declared canvas. A section declares 1290 by 1220 while its
     furniture occupies about 932 by 648; fitting the declaration threw
     away a third of the scale across and nearly half of it down, and
     left the empty remainder on screen looking like part of the room.
     The declared size still bounds where a desk may be dragged. */
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (l, t, r, b) => {
    x0 = Math.min(x0, l); y0 = Math.min(y0, t);
    x1 = Math.max(x1, r); y1 = Math.max(y1, b);
  };
  for (const shape of (section && section.shapes) || []) {
    const spec = seatingState.shapes[shape.kind];
    if (!spec) continue;
    // A turned rectangle needs a bigger box than an upright one: the
    // bounding box of a w by h at angle t is w|cos t| + h|sin t| wide.
    const [w, h] = shapeSize(shape);
    const r = (shape.angle || 0) * Math.PI / 180;
    const bw = Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r));
    const bh = Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r));
    grow(shape.at[0] - bw / 2, shape.at[1] - bh / 2,
         shape.at[0] + bw / 2, shape.at[1] + bh / 2);
    for (const seat of shape.seats || []) {
      const [x, y] = cardPosition(shape, seat);
      grow(x - CARD_W / 2, y - CARD_H / 2, x + CARD_W / 2, y + CARD_H / 2);
    }
  }
  for (const note of (section && section.notes) || [])
    grow(note.at[0] - 70, note.at[1] - 14, note.at[0] + 70, note.at[1] + 14);

  if (x0 === Infinity) {
    /* Nothing drawn yet, so there is nothing to fit.

       **Not the declared canvas.** Since the canvas lost its edges
       that number is a record of how far a room has ever reached,
       not a thing to measure against -- and `new_section` declares
       2400 by 1600, so a brand-new room opened at 19% and the first
       desk dropped into it would have been a speck. A modest box
       instead: an empty room should open at a size somebody can work
       at, and the moment there is any furniture this branch is not
       taken.

       `empty` is carried on the box because `fitZoom` is handed the
       box and not the section, and "there is nothing here" is the
       one thing it cannot work out from a rectangle. */
    return { x: 0, y: 0, w: 1000, h: 700, empty: true };
  }
  return { x: x0 - PAD, y: y0 - PAD,
           w: x1 - x0 + PAD * 2, h: y1 - y0 + PAD * 2 };
}

/* name -> the size it fits at. Measuring costs a layout, so each
   distinct name is measured once; a class has about as many first names
   as students, and every re-draw after the first is cache hits. */
const nameFits = new Map();
let nameProbe = null;

function nameSize(text, wide = CARD_W) {
  /* `wide` is the card this name is going into, which is not always a
     chair: the unseated rail draws the same card narrower, and sizing
     its names against the room's 104 made every one of them come out
     at the room's type size. A rail card then measured 86 by 46 next
     to a seated card drawn at the room's zoom, which in a full class
     is 31% -- the same person three times larger while waiting for a
     chair than once they had one.

     Cached per width as well as per name, or the first room card
     measured would answer for every rail card after it. */
  if (!text) return NAME_SIZES[0];
  const key = wide + "|" + text;
  if (nameFits.has(key)) return nameFits.get(key);
  if (!nameProbe) {
    /* A real card, off screen, so it is measured under the rules that
       will draw it. A bare div with a hand-copied font would be a
       second copy of `.seatcard .top`, and the two would drift. */
    nameProbe = el("div", "seatcard measuring");
    nameProbe.appendChild(el("div", "top"));
    document.body.appendChild(nameProbe);
  }
  const line = nameProbe.firstChild;
  line.textContent = text;
  let chosen = NAME_SMALLEST;
  for (const size of NAME_SIZES) {
    line.style.fontSize = size + "px";
    if (line.getBoundingClientRect().width <= wide - 10) {
      chosen = size;
      break;
    }
  }
  nameFits.set(key, chosen);
  return chosen;
}

function refit() {
  /* Fit means fit: the zoom goes back to automatic and so does the
     position. A Fit that left the room dragged half off the window
     would be answering half the question. */
  seatingZoom = null;
  pan.x = 0;
  pan.y = 0;
}

function seatingDirty() {
  return seatingRoom !== null && seatingState !== null
    && JSON.stringify(seatingRoom) !== JSON.stringify(seatingState.room);
}

function sectionDirty(at) {
  /* Whether one room differs from what is on disk.

     Per section, because the rooms are independent: how 820 is laid
     out and how its papers come off the stack has nothing to do with
     830, and an instructor who has rearranged one should not have to
     save -- or discard -- the other to act on it. */
  if (!seatingRoom || !seatingState) return false;
  const now = (seatingRoom.sections || [])[at];
  const was = (seatingState.room.sections || [])[at];
  return JSON.stringify(now) !== JSON.stringify(was);
}

function dirtySections() {
  return ((seatingRoom && seatingRoom.sections) || [])
    .map((s, i) => i).filter(sectionDirty);
}

function roomWith(only) {
  /* The room as it is on disk, with one section replaced by the one
     being edited. Saving a room means saving that room: the others
     keep whatever they had, including whatever somebody else's tab
     wrote.

     `versions` comes along because the letters are room-wide -- there
     is one alphabet in play, not one per section -- so a spread that
     changed them changed them for the file. */
  const out = JSON.parse(JSON.stringify(seatingState.room));
  out.sections[only] = JSON.parse(JSON.stringify(seatingRoom.sections[only]));
  out.versions = JSON.parse(JSON.stringify(seatingRoom.versions));
  return out;
}

function showing() {
  /* The room is being shown rather than worked on.

     Projector mode and Up Next are the two, and they are not modes:
     they cross whatever mode is underneath and give it back on the
     way out. While either is on, nothing drawn on the canvas is a
     control -- no drag, no handles, no pins, no keyboard nudge --
     because somebody is looking at this from the back of a room and
     a stray click should not move a desk.

     One predicate rather than `upnext` tested at each site, which is
     how projector mode came to be missing from four of them: a desk
     could be dragged, a name could be moved, a group label could be
     pushed around, and every pin was on show, all while the room was
     on the wall.
  */
  return projecting() || upnext;
}

function projecting() {
  return document.body.classList.contains("projecting");
}

function fullscreen() { return Boolean(document.fullscreenElement); }

/* Projector mode and fullscreen are two different wishes and used to
   be one button. Projecting is "show the room and nothing else, and
   do not let me move anything by accident"; fullscreen is "use the
   whole screen". Either is useful without the other -- a projector
   mirroring a window wants the first, and drawing a big room on a
   second monitor wants the second -- so they are two controls in two
   places, the first with the display switches and the second with
   the zoom, which is the question it belongs to. */
function setProjecting(on) {
  if (on === projecting()) return;
  if (on) {
    modeBefore = seatingMode;
    selected = null;
    picked = null;
    selectedChair = null;
    banded = [];            // a selection is an edit in progress
    closeDrawers();         // every drawer, not only the furniture
  } else {
    enterMode(modeBefore);         // back where you were, not somewhere neutral
  }
  document.body.classList.toggle("projecting", on);
  paintChrome();
  if (seatingRoom) { sizeSeating(); refit(); renderSeating(); }
}

async function toggleFullscreen() {
  const view = document.getElementById("view-seating");
  try {
    if (fullscreen()) await document.exitFullscreen();
    else if (view.requestFullscreen)
      await view.requestFullscreen({ navigationUI: "hide" });
    else throw new Error("not offered");
  } catch (err) {
    toast("This browser would not go fullscreen — use the window's own.");
  }
  paintChrome();
}

function paintChrome() {
  /* The buttons whose icon or state depends on something other than
     the room: the two display switches, projector mode, fullscreen.

     Accent means one thing here -- "this is the state you are in".
     It used to also mean "look at me", which is why Present was
     accented while it was off. A switch that is lit when unused has
     nothing left to say when it is used. */
  const set = (id, icon, on, title) => {
    const b = document.getElementById(id);
    if (!b) return;
    b.textContent = "";
    b.appendChild(svgIcon(ICON[icon]));
    b.classList.toggle("on", Boolean(on));
    b.setAttribute("aria-pressed", String(Boolean(on)));
    b.title = title;
  };
  /* One button, two jobs, because they are the same question asked of
     two different things: which letter is on this seat. Outside
     Printing it is the seat's own letter; inside Printing it is the
     version of the paper that lands there, and the circle says so. */
  const printing = seatingMode === "printing";
  set("seat-versions", printing ? "vletters" : "letters",
      printing ? showVersions : showSlots,
      printing ? "Version labels" : "Seat letters");
  set("seat-labels", "tag", showLabels, "Group labels");
  set("seat-upnext", "upnext", upnext,
      upnext ? "Stop showing who is up"
             : "Up Next: light one student, one group, or one from "
               + "each group");
  const bgBtn = document.getElementById("seat-bg");
  if (bgBtn) {
    const section = currentSection();
    bgBtn.textContent = "";
    bgBtn.appendChild(svgIcon(ICON.backdrop));
    bgBtn.hidden = !section || projecting();
    bgBtn.removeAttribute("aria-pressed");     // it opens, not toggles
    bgBtn.setAttribute("aria-haspopup", "menu");
    const now = BACKGROUNDS.find(o => o.value === backgroundOf(section));
    bgBtn.title = "Background: " + (now ? now.label.toLowerCase() : "grey");
    bgBtn.onclick = e => { e.stopPropagation(); toggleBackgrounds(); };
  }

  set("seat-project", "projector", projecting(),
      projecting() ? "Back to editing — escape does it too"
                   : "Projector mode: the room and nothing else");
  set("seat-full", fullscreen() ? "shrink" : "grow", fullscreen(),
      fullscreen() ? "Leave fullscreen" : "Fill the screen");

  const plus = document.getElementById("seat-plus");
  const section = currentSection();
  const shape = selected && selected.kind === "shape"
    ? (section && (section.shapes || []).find(s => s.id === selected.id))
    : (selected && selected.kind === "group" && section
       ? shapesHolding(section,
           groupsOf(section).find(g => g.id === selected.id) || {})[0] : null);
  const drawered = seatingMode === "groups" || seatingMode === "printing"
    || seatingMode === "people";
  const wanted = !projecting() && !upnext && !numbering && section
    && (drawered || (seatingMode === "seats" && shape));
  plus.hidden = !wanted;
  plus.classList.toggle("on", drawered && paletteOpen);
  /* The glyph says what the corner does in this mode. A plus where
     the action is adding something; a wand where it is asking the
     room to work something out. The position is the constant: the
     one thing this mode can do that is not about a selection. */
  plus.textContent = "";
  /* Two different controls sharing one corner, and they should look
     it.

     Material's rule is that a floating button carries the *one*
     primary action of a screen, and that overflow -- the secondary,
     the occasional, the settings -- belongs in a menu and not in
     that button. Groups and Seats have a primary action, which is
     adding a thing, so there the corner is a proper floating button:
     accent-filled, a plus, turning to a cross when it is open.

     People and Printing have no single primary action, only a short
     list. So there the corner is an overflow control: the three dots
     every toolbar uses, drawn quiet -- island-coloured, with the
     island's own edge -- so it reads as one of the islands rather
     than as the promoted action.

     The wand was neither. "Magic" is a mood, not a kind of control,
     and it gave the same prominence to a menu that the plus gives to
     a command. */
  const menuish = seatingMode === "printing" || seatingMode === "people";
  plus.classList.toggle("menubtn", menuish);
  if (menuish) plus.appendChild(svgIcon(ICON.more));
  else plus.appendChild(svgIcon(ICON.plus));
  plus.title = seatingMode === "seats" ? "Add a seat to this group"
    : seatingMode === "printing" ? "More: what Printing can do to this room"
    : seatingMode === "people" ? "More: what you can do to the whole room"
    : "Add a group";
  plus.setAttribute("aria-haspopup", menuish ? "menu" : "false");
  plus.setAttribute("aria-label", plus.title);
  plus.setAttribute("aria-expanded", String(drawered && paletteOpen));
  plus.onclick = e => {
    e.stopPropagation();
    if (seatingMode === "seats") addChair(section, shape);
    else togglePalette();
  };
}

// ---------------------------------------------------------------- render --

function renderSeating() {
  const sections = (seatingRoom && seatingRoom.sections) || [];
  const empty = document.getElementById("seating-empty");

  drawRail();
  drawSections(sections);
  drawSaveMenu();
  const saving = document.getElementById("seat-saving");
  saving.hidden = !seatingDirty();
  const btn = document.getElementById("seat-save");
  if (btn) {
    const mine = dirtySections();
    btn.classList.toggle("elsewhere",
                         mine.length > 0 && !mine.includes(seatingSection));
    btn.title = mine.length > 1 ? `${mine.length} rooms have unsaved changes`
      : "Unsaved changes";
  }

  if (!sections.length) {
    drawEmpty(empty);
    empty.hidden = false;
    seatingCanvas().textContent = "";
    seatingPen().hidden = true;
    document.getElementById("seat-strip").hidden = true;
    return;
  }
  empty.hidden = true;

  const section = currentSection();
  drawPen(section);
  drawRoom(section);
  drawPalette(section);
  /* One write re-tints everything: the surface, the dot grid, and
     the sample on each swatch, which wears the same attribute. */
  document.querySelector(".seatapp").dataset.bg = backgroundOf(section);
  drawStrip(section);
  drawHues(section);           // after the strip: it reads the strip's dot
  drawBackgrounds(section);
  placePen();                  // after the strip too: it measures it
  /* Crosshair only where a drag draws a band. In People, in
     Printing, and under either overlay a drag moves the view, and a
     crosshair there promises a selection that is not on offer. */
  seatingPaper().classList.toggle("canband", Boolean(bandKind()));
  drawStageBar(section, sections.length);
  paintWalk();                 // `drawn.box` may have moved under it
  showOpen();                  // after the contents, so the height is real
  // The plus belongs to the mode and the selection, so it is redrawn
  // with them rather than only when a switch is flipped.
  paintChrome();
}

function enterMode(value) {
  /* Printing turns the seat letters off and the version labels on,
     because the letters it is about are the versions -- two letters on
     one card is two answers to one question. Leaving puts the seat
     letters back the way the instructor had them, which is the part
     that has to be remembered: a switch the app flipped is a switch
     the app owes back. */
  const was = seatingMode;
  seatingMode = value;
  picked = null;
  selectedChair = null;
  /* Both belong to Printing and to a moment. `walking` was left
     behind on the way out, so every press on the paper in People
     mode went on drawing a route for a job nobody was doing. */
  numbering = null;
  walking = null;
  banded = [];                   // a catch belongs to the mode that made it
  paintWalk();
  if (value === "printing" && was !== "printing") {
    slotsBefore = showSlots;
    showSlots = false;
    showVersions = true;
  } else if (value !== "printing" && was === "printing") {
    if (slotsBefore !== null) showSlots = slotsBefore;
    slotsBefore = null;
    showVersions = false;
  }
  paintChrome();
}

function drawRail() {
  /* All five modes, always, in order -- even when only one of them is
     visible. Furling is done by collapsing the other four to nothing
     rather than by leaving them out, which is what makes the current
     mode rise into its own place in the list when the menu opens: the
     rows above it grow and push it up. Nothing has to move it there,
     and there is no moment where the list is in the wrong order. */
  const rail = document.getElementById("seat-modes");
  rail.classList.toggle("open", railOpen);   // before the rows exist
  rail.textContent = "";
  const column = el("div", "railmodes");
  for (const mode of MODES) {
    const b = el("button", "ibtn" + (mode.value === seatingMode ? " on" : ""));
    b.type = "button";
    b.title = mode.why;
    b.setAttribute("aria-pressed", String(mode.value === seatingMode));
    b.appendChild(svgIcon(ICON[mode.icon]));
    b.appendChild(el("span", "ilabel", mode.label));
    /* The chevron rides inside the current mode's own button rather
       than sitting beside the column as a button of its own. A
       separate one cost forty pixels of a bottom edge that has none
       to spare, and it put two targets on screen for one question --
       "which mode" and "show me the modes" are the same question when
       only one of them is visible. Hidden unless furled. */
    if (mode.value === seatingMode) {
      const chev = svgIcon(ICON.chev);
      chev.setAttribute("class", "railchev");
      b.appendChild(chev);
    }
    if (!BUILT.has(mode.value)) b.classList.add("soonish");
    b.onclick = () => {
      if (!BUILT.has(mode.value)) { toast(mode.why); return; }
      // Furled, the current mode's button is the handle on the list:
      // it opens it, and pressing it again puts it away.
      if (rail.classList.contains("furled") && mode.value === seatingMode) {
        railOpen = !railOpen;
        if (railOpen) { paletteOpen = false; saveOpen = false; }
        showOpen();               // not a redraw: the rows must survive
        return;
      }
      enterMode(mode.value);
      railOpen = false;              // picking one is also closing it
      renderSeating();
    };
    column.appendChild(b);
  }
  rail.appendChild(column);
  layoutRail();
}

function railWidthUnfurled(rail) {
  /* How wide the rail would be with all five modes across, measured on
     a copy.

     The first version of this measured the real thing: take `.furled`
     off, read `offsetWidth`, put it back. I wrote that it could not
     paint because nothing had yielded -- which is true of painting and
     beside the point. Reading `offsetWidth` forces a style recalc, and
     that recalc *commits* the unfurled style, which starts every
     transition on the way to it. Putting the class back a line later
     starts them all again in reverse. So the rail jumped open and
     snapped shut on every render -- every drag, every selection, every
     resize -- because measuring it was indistinguishable from opening
     it.

     A detached copy has the same ancestors and the same classes, so
     every media query that applies to the rail applies to it, and its
     transitions are turned off and it is never on screen. */
  const ghost = rail.cloneNode(true);
  ghost.classList.remove("furled", "open");
  ghost.style.cssText = "position:absolute;left:-9999px;top:0;"
    + "visibility:hidden;transform:none;transition:none";
  for (const node of ghost.querySelectorAll("*"))
    node.style.transition = "none";
  rail.parentNode.appendChild(ghost);
  const wide = ghost.offsetWidth;
  ghost.remove();
  return wide;
}

function setFurled(rail, furl) {
  /* Crossing the threshold happens at once, not over a fifth of a
     second.

     Animated, narrowing the window stood the whole rail up as a
     column of five full-height rows and then folded it away, which is
     the opposite of what the fold is for -- you asked for less and
     briefly got more. Opening and closing the list is a gesture and
     should be watchable; changing which rail you have is a layout
     change and should already have happened.

     The flush between the two class changes is the point: it commits
     the new geometry while motion is off, so removing `nomotion`
     afterwards has nothing left to animate. */
  if (rail.classList.contains("furled") === furl) return;
  rail.classList.add("nomotion");
  rail.classList.toggle("furled", furl);
  void rail.offsetHeight;
  rail.classList.remove("nomotion");
}

const PRINT_BYS = [
  { value: "group", label: "By group",
    why: "One number per group, and a position for each seat within "
      + "it -- so the stack comes out in piles you can hand to a "
      + "table at a time." },
  { value: "seat", label: "By seat",
    why: "One running number across the whole room, ignoring groups "
      + "-- so the stack comes out in the order you will walk it." },
];

function layoutRail() {
  /* Furl when the rail, the zoom island and the plus can no longer
     share the bottom edge.

     Measured, not a breakpoint. The rail's width is five words in
     whatever font the system hands us, and the zoom island's width
     moves with the number in it -- "100%" is wider than "39%" -- so a
     number written in the stylesheet would be wrong on somebody
     else's machine and wrong here at some zoom levels.

     Measured *unfurled*, whatever state it is in: the question is
     whether the open row would fit, not whether the closed one does.
     Removing the class and reading `offsetWidth` in the same tick
     forces a layout but cannot paint, so nothing flickers. */
  const rail = document.getElementById("seat-modes");
  if (!rail || !rail.firstChild) return;

  /* Nothing is decided while the rail is not on screen.

     Projector mode and Up Next both hide it with `display: none`, and
     this used to run anyway: the clone measured 0 wide, 0 is narrower
     than anything, so it concluded the full rail fits and took the
     `furled` class off. The rail then came back unfurled when you left
     the mode and folded itself away a moment later, in front of you.

     Taking the class off was never the right answer either. Whether
     the rail furls is a fact about the window, and a window does not
     stop having a width because something is covering the rail. */
  if (rail.offsetParent === null) {
    /* Nothing is decided while it is off screen -- but the nudge it
       left behind is not a decision, it is a leftover. Up Next hides
       the rail, and the strip that stays behind was still sitting
       wherever the last furled rail had been pushed to. */
    const stack = document.getElementById("seat-bottom");
    if (stack) stack.style.left = stack.style.transform = "";
    return;
  }

  const wide = railWidthUnfurled(rail);
  const zoom = document.querySelector("#view-seating .at-bl");
  const half = seatingPaper().clientWidth / 2;
  // The rail is centred, so half of it has to clear whichever corner
  // is further in: the zoom island on the left, the plus on the right.
  const need = wide / 2 + Math.max((zoom ? zoom.offsetWidth : 0) + 26, 70);
  const furl = need > half;
  setFurled(rail, furl);
  if (!furl && railOpen) {
    railOpen = false;                // a wide window has no list to close
    rail.classList.remove("open");
  }

  /* Centred in the window, and nudged only when centred would overlap.

     Furling alone does not finish the job: at 530 the two corners take
     two thirds of the bottom edge between them, so even a 125px pill
     centred on the window sits eight pixels inside the zoom island.
     There is room -- 226px of it -- just not in the middle.

     So: want the window's centre, and clamp that into what is free.
     Above about 545 the clamp never bites and the pill is exactly
     centred, which is the behaviour to keep; below it the pill slides
     the smallest distance that clears, rather than being re-centred in
     the gap and sitting visibly off to one side at every width.

     The old version of this idea was deleted last round because the
     rail crept sideways as the zoom readout changed width -- "100%" is
     wider than "39%". That cause is gone: `.zoomnum` has a fixed width
     now, so the left bound is a constant for a given window and
     nothing moves while you zoom. The plus is reserved whether or not
     it is showing, for the same reason: a bound that changes with the
     mode would walk the pill about as you worked. */
  /* The nudge moves the whole stack, not the rail alone: they are one
     column now, and a rail shifted out from under its own strip would
     be worse than either of them overlapping the zoom. */
  const stack = document.getElementById("seat-bottom");
  if (!furl) {
    stack.style.left = stack.style.transform = "";
    return;
  }
  const pill = rail.offsetWidth;
  const lo = (zoom ? zoom.offsetWidth : 0) + 12 + 10;
  const hi = half * 2 - (12 + 44 + 10) - pill;
  const mid = half - pill / 2;
  stack.style.left = Math.round(Math.max(lo, Math.min(mid, hi))) + "px";
  stack.style.transform = "none";
  const here = rail.querySelector(".railmodes .ibtn.on");
  if (here) here.title = !furl ? (MODES.find(m => m.value === seatingMode)
                                  || {}).why
    : railOpen ? "Put the list away" : "Every mode";
}


function rosterSections() {
  /* The section names the roster actually uses, distinct and sorted.

     These and not something typed: `standing` filters the rail by
     comparing a room's section name to this field, and a name that
     matches nothing turns the filter off rather than erroring. */
  const all = (seatingState && seatingState.sections) || {};
  return [...new Set(Object.values(all).filter(Boolean))].sort();
}

function drawEmpty(host) {
  /* An empty state has to be a door, not a sign.

     This read "the canvas is where you lay the desks out" and offered
     nothing to lay them on, because every control that adds furniture
     adds it to a *section* and a new course has none. Nothing in the
     app made the first one. */
  /* Reached only when starting one failed -- `loadSeating` does it on
     the way in. So this is a retry, and the reason is in the toast
     that the failure already raised. */
  host.textContent = "No room drawn for this course yet.";
  const named = rosterSections();
  const go = el("button", "startroom", "Start the room");
  go.type = "button";
  go.title = named.length
    ? "One room per section on the roster: " + named.join(", ")
    : "One room to lay desks out on";
  go.onclick = async () => {
    if (await startRoom()) { sizeSeating(); renderSeating(); }
  };
  host.appendChild(go);
}

async function startRoom(quiet) {
  /* The server builds it, so `room.new_section` has one definition.

     **Groups, not People.** A room with no furniture has nowhere to
     put anybody, and the plus that opens the shape palette exists
     only in Groups -- so landing in People would mean a bare canvas,
     a rail full of students and no way to begin. The rail is still
     People's; nobody is being hidden, there is just nothing to seat
     them on yet.

     Does not render. The caller does, because the one that matters
     is `loadSeating`, which has its own sizing to do first. */
  try {
    const out = await api("/api/seating/start", { room: seatingRoom });
    seatingRoom = out.room;
    seatingSection = 0;
    enterMode("groups");
    if (!quiet) toast(out.note);
    return true;
  } catch (err) { toast(err.message, true); return false; }
}

/* Which room: the app's one choice control (`makeTrack`, DESIGN 26.6),
   drawn in the island's colours (seating.css). */
function drawSections(sections) {
  const host = document.getElementById("seat-sections");
  host.textContent = "";
  host.hidden = sections.length < 2;
  if (sections.length < 2) return;
  const at = Math.min(seatingSection, sections.length - 1);
  makeTrack({ el: host, label: "Section", value: at,
              choices: sections.map((s, i) => ({ value: i, text: s.name || `section ${i + 1}` })),
              onPick: (i) => goToSection(i) });
}

function goToSection(i) {
  seatingSection = i;
  selected = null;
  picked = null;
  // Up Next is not reset here. Each room keeps its own walk, which is
  // the same reason the count must not be carried across: a position
  // counted against one roomful of people means nothing in the other.
  refit();                         // each room fits on its own terms
  renderSeating();
}

function drawRoom(section) {
  const s = seatingState;
  const canvas = seatingCanvas();
  canvas.textContent = "";
  canvas.className = "canvas mode-" + seatingMode
    + "";       // `paintUpnext` adds `hushed`, once it knows there is
                //  somebody to hush the room for

  /* Everything is drawn relative to the content box, not to (0, 0) of
     the declared canvas. The model stays in room coordinates; only the
     drawing subtracts the origin, and `roomPoint` adds it back. */
  const area = contentBox(section);
  drawn = { shapes: {}, cards: {}, seats: [], labels: [], box: area,
            slots: {}, badges: [] };
  const ox = area.x, oy = area.y;

  canvas.style.width = area.w + "px";
  canvas.style.height = area.h + "px";

  const bySeat = groupOfSeat(section);
  const where = {};

  for (const shape of section.shapes || []) {
    const spec = s.shapes[shape.kind];
    if (!spec) continue;                   // a shape this build cannot draw
    const group = (shape.seats || []).map(x => bySeat[x.id]).find(Boolean);
    const hue = hueOf(section, group);
    const chroma = chromaOf(group);

    /* Two elements, not one. `.deskwrap` carries the position, the
       size and the rotation; `.shape` is only the silhouette inside
       it. Everything that belongs to the desk -- the resize handles,
       the rotation handle, the nine label anchors -- goes in the wrap,
       so it moves and turns with the desk for free.

       That is also the fix for the anchors that stayed behind when a
       desk was dragged: they were separate elements being tracked by
       hand, and the hand missed them. */
    const [sw, sh] = shapeSize(shape);
    const wrap = el("div", "deskwrap");
    wrap.style.left = (shape.at[0] - sw / 2 - ox) + "px";
    wrap.style.top = (shape.at[1] - sh / 2 - oy) + "px";
    wrap.style.width = sw + "px";
    wrap.style.height = sh + "px";
    if (shape.angle) wrap.style.transform = `rotate(${shape.angle}deg)`;
    // The hue goes on the wrap, not on the silhouette: the grips and
    // the rotation handle are the silhouette's *siblings*, so a
    // custom property set on it reaches none of them, and they came
    // out invisible -- white dots on white paper.
    tint(wrap, hue, chroma);
    canvas.appendChild(wrap);

    const box = el("div", "shape " + spec.css);
    polygonInto(box, spec.css, ...shapeSize(shape));
    wrap.appendChild(box);
    if (isSelected(group, shape)) wrap.classList.add("chosen");
    if (group && banded.includes(group.id)) wrap.classList.add("banded");
    if (numbering) {
      /* The table is as much "this group" as any chair at it. Only
         the chairs answered at first, which meant aiming at a seat
         to choose a group -- and in Printing the seats are carrying
         numbers and versions you might be trying to hit instead. */
      if (printBy() === "group" && group) {
        box.classList.add(numbering.taken.includes(group.id)
                          ? "counted" : "tocount");
        box.onpointerdown = e => {
          e.preventDefault();
          e.stopPropagation();
          takeNext(group.id);
        };
      }
    } else if (showing()) {
      // Shown, not edited: no drag, no keyboard nudge, no handles.
    } else if (seatingMode === "groups") {
      box.classList.add("movable");
      box.tabIndex = 0;
      box.onkeydown = e => nudgeShape(e, section, shape);
      box.onpointerdown = e => dragShape(e, section, shape);
      if (!placingLabel
          && (isSelected(group, shape) || isSelected(null, shape)))
        addHandles(wrap, section, shape);
    } else if (seatingMode === "seats") {
      // The desk itself, not its group: this mode is about the
      // furniture, and a group spanning two desks would otherwise
      // leave it ambiguous which one's chairs were being moved.
      box.classList.add("movable");
      if (isSelected(null, shape)) wrap.classList.add("chosen");
      box.onpointerdown = e => {
        if (spaceDown) return;
        if (addToBand(e, (shape.seats || [])[0]
                           && (shape.seats || [])[0].id)) return;
        e.preventDefault();
        selectedChair = null;
        choose(null, shape);
      };
    } else {
      box.onpointerdown = e => { e.preventDefault(); choose(group, shape); };
    }
    drawn.shapes[shape.id] = wrap;

    for (const seat of shape.seats || []) {
      const [x, y] = cardPosition(shape, seat);
      where[seat.id] = [x, y];
      const who = s.names[seat.student];
      const card = el("div", "seatcard" + (who ? "" : " empty")
        + (banded.includes(seat.id) ? " banded" : ""));
      tint(card, hue, chroma);
      card.style.left = (x - CARD_W / 2 - ox) + "px";
      card.style.top = (y - CARD_H / 2 - oy) + "px";
      // The letter is filled in on the second pass, once every seat's
      // position is known -- a seat's letter depends on where all the
      // others are, so none of them can be worked out one at a time.
      fillCard(card, who, "");

      if (showing()) {
        // Shown, not edited, whatever mode is underneath: no cards to
        // drag, and no pins, which are an editing control and not a
        // thing the back of the room needs to see.
      } else if (seatingMode === "people") {
        /* Pinned: somebody who has to sit where they are. The card
           stops being draggable rather than springing back, because
           springing back is a thing that looks like a missed drop,
           and the point of the pin is that the move was never on. */
        const held = isPinned(seat);
        card.classList.toggle("pinned", held);
        if (who && !held) card.classList.add("movable");
        if (picked && picked.seat === seat) card.classList.add("picked");
        if (!held) card.onpointerdown = e => dragName(e, card, { seat: seat });

        /* The pin itself, bottom right.

           Shown when it is set, when the card is hovered, and when
           the card is the one in hand. The last of those is what
           makes it reachable under a finger, which has no hover --
           tap somebody, then tap their pin. Always showing all
           twenty-five would be a row of grey dots nobody is looking
           for. */
        const tack = el("button", "pin");
        tack.type = "button";
        tack.tabIndex = -1;
        tack.title = held ? "Unpin: let this person be moved again"
                          : "Pin: keep this person in this chair";
        tack.setAttribute("aria-pressed", String(held));
        tack.appendChild(svgIcon(ICON.pin));
        // `pointerdown`, not `click`: the card starts a drag on
        // pointerdown, so a click handler here fires after the drag
        // has already begun.
        tack.onpointerdown = e => {
          e.preventDefault();
          e.stopPropagation();
          togglePin(seat);
        };
        if (who) card.appendChild(tack);
      } else if (numbering) {
        /* Armed: every click is "this one next", and nothing else on
           the canvas does anything until the run is over. */
        const mine = printBy() === "group" ? (group && group.id) : seat.id;
        const at = mine ? numbering.taken.indexOf(mine) : -1;
        if (at >= 0) card.classList.add("counted");
        else card.classList.add("tocount");
        card.onpointerdown = e => {
          e.preventDefault();
          e.stopPropagation();
          if (mine) takeNext(mine);
        };
      } else if (seatingMode === "printing") {
        /* Click a seat to pick it, click a second to trade versions.

           The same gesture People mode uses to move somebody, because
           it is the same shape of act: choose a thing, choose where it
           goes. Clicking the one you already have puts it down. */
        if (seat.id === selectedChair) card.classList.add("picked");
        if (selectedChair && seat.id !== selectedChair)
          card.classList.add("chairable");
        card.onpointerdown = e => {
          e.preventDefault();
          e.stopPropagation();
          if (selectedChair && selectedChair !== seat.id) {
            swapVersions(section, selectedChair, seat.id);
            return;
          }
          selectedChair = selectedChair === seat.id ? null : seat.id;
          selected = null;
          renderSeating();
        };
      } else if (seatingMode === "seats") {
        card.classList.add("movable", "chairable");
        if (seat.id === selectedChair) card.classList.add("picked");
        card.tabIndex = 0;
        card.onkeydown = e => nudgeSeat(e, section, shape, seat);
        card.onpointerdown = e => dragChair(e, card, section, shape, seat);
      } else if (seatingMode !== "groups") {
        card.onpointerdown = e => { e.preventDefault(); choose(group, shape); };
      }
      canvas.appendChild(card);
      drawn.cards[seat.id] = card;
      drawn.seats.push({ id: seat.id, x: x, y: y, seat: seat, shape: shape });
    }
  }

  if (showLabels) {
    for (const group of groupsOf(section)) {
      const ids = (group.seats || []).filter(id => where[id]);
      if (!ids.length || !group.label) continue;
      const [x, y] = labelPoint(section, group, ids, where);
      const tag = el("div", "pill", group.label);
      tint(tag, hueOf(section, group), chromaOf(group));
      if (isSelected(group, null)) tag.classList.add("chosen");
      tag.style.left = (x - ox) + "px";
      tag.style.top = (y - oy) + "px";
      // A label is draggable only while the room is being worked on.
      // This one was never gated at all, so a group's name could be
      // pushed around the wall during Up Next.
      if (!showing()) {
        tag.title = "Drag to move it; click twice to rename";
        tag.onpointerdown = e =>
          dragLabel(e, tag, section, group, ids, where);
      }
      canvas.appendChild(tag);
      drawn.labels.push({ el: tag, seats: ids, group: group,
                         at: [x - ox, y - oy] });
    }
  }

  /* Seat letters, now that every position is in. One pass per group,
     because that is the unit a letter is relative to. */
  for (const group of groupsOf(section))
    Object.assign(drawn.slots, slotsOf(section, group, where));
  /* And the seats in no group: each is a group of one in every other
     rule, so each is its own A. */
  for (const seat of drawn.seats)
    if (!(seat.id in drawn.slots)) drawn.slots[seat.id] = "A";

  if (showSlots || showVersions)
    for (const seat of drawn.seats) {
      const card = drawn.cards[seat.id];
      if (!card) continue;
      if (showSlots)
        card.appendChild(el("span", "ver", drawn.slots[seat.id] || ""));
      if (showVersions && seat.seat.version) {
        const v = el("span", "vcircle", seat.seat.version);
        card.appendChild(v);
        if (seatingMode === "printing") {
          v.title = "Drag onto another seat to trade papers; "
            + "press twice to type a letter.";
          holdBadge(v, {
            id: seat.id, kind: "version",
            swap: other => swapVersions(section, seat.id, other),
            type: text => {
              /* Only a letter the room is actually printing. A seat
                 lettered "Q" in a room of A to D prints nothing --
                 `seats_of` would hand "Q" to the build and the build
                 has no paper by that name. */
              const want = text.trim().toUpperCase();
              const letters = (seatingRoom && seatingRoom.versions) || [];
              if (!letters.includes(want)) {
                toast(`This room prints ${letters.join(", ")}. `
                      + "Use \u201cSet version count\u201d for more.", true);
                renderSeating();
                return;
              }
              seat.seat.version = want;
              renderSeating();
            },
            pick: () => {
              selectedChair = selectedChair === seat.id ? null : seat.id;
              selected = null;
              renderSeating();
            },
          });
          drawn.badges.push({ id: seat.id, kind: "version", el: v,
                              x: seat.x, y: seat.y });
        }
      }
    }

  if (numbering) paintNumbering(section, where, ox, oy);
  else if (seatingMode === "printing" && !upnext)
    paintPrintOrder(section, where, ox, oy);

  if (upnext) paintUpnext(section, where, ox, oy);

  /* The nine places this group's label may sit, shown only while it
     is selected. There is no picker control: these *are* the control.

     Drawn inside each desk's own wrap, as percentages of it, so they
     move and turn with the desk. Tracked separately they were the
     elements that stayed behind when a desk was dragged. */
  /* Only while a label is actually being dragged.

     They used to show whenever a group was selected, which put nine
     white dots on exactly the nine points the eight resize handles
     occupy -- two sets of handles on one desk, which is what that
     looked like. They are feedback for one gesture, so they belong
     to that gesture, and the handles stand down for its duration. */
  if (showLabels && placingLabel && selected
      && selected.kind === "group") {
    const group = groupsOf(section).find(g => g.id === selected.id);
    const at = group && group.label_at;
    for (const shape of group ? shapesHolding(section, group) : []) {
      const wrap = drawn.shapes[shape.id];
      if (!wrap) continue;
      for (const key of Object.keys(ANCHORS)) {
        const [fx, fy] = ANCHORS[key];
        const on = at && at.shape === shape.id && at.anchor === key;
        const dot = el("div", "anchor" + (on ? " on" : ""));
        dot.dataset.spot = shape.id + ":" + key;
        dot.style.left = (50 + fx * 100) + "%";
        dot.style.top = (50 + fy * 100) + "%";
        wrap.appendChild(dot);
      }
    }
  }

  for (const note of section.notes || []) {
    const tag = el("div", "roomnote", note.text || "");
    tag.style.left = (note.at[0] - ox) + "px";
    tag.style.top = (note.at[1] - oy) + "px";
    canvas.appendChild(tag);
  }

  applyZoom(section);
}

function paintNumbering(section, where, ox, oy) {
  /* While numbering, the only numbers on screen are the ones already
     clicked. Showing the old order underneath would be showing two
     answers at once, and the whole point of clicking them in order is
     that you are replacing the old one. */
  numbering.taken.forEach((id, i) => {
    const seats = printBy() === "group"
      ? (groupsOf(section).find(g => g.id === id) || {}).seats || [id]
      : [id];
    if (printBy() === "group") {
      const ids = seats.filter(s => where[s]);
      if (!ids.length) return;
      const xs = ids.map(s => where[s][0]), ys = ids.map(s => where[s][1]);
      const group = groupsOf(section).find(g => g.id === id);
      const tag = el("span", "ordertag group", String(i + 1));
      tint(tag, hueOf(section, group), chromaOf(group));
      tag.style.left = ((Math.min(...xs) + Math.max(...xs)) / 2 - ox) + "px";
      tag.style.top = (Math.min(...ys) - CARD_H / 2 - 24 - oy) + "px";
      seatingCanvas().appendChild(tag);
    } else {
      const card = drawn.cards[id];
      if (card) card.appendChild(el("span", "ordertag seat", String(i + 1)));
    }
  });
}

function paintPrintOrder(section, where, ox, oy) {
  /* The numbers: where each group falls in the stack, and where each
     seat falls inside its group.

     Top left of the card, opposite the version in the top right. A
     seat in Printing carries exactly two facts and they sit in the
     two corners, which is as much as a card that already holds a name
     can be asked to say.

     Clicking a number edits that number and nothing else -- it stops
     the event, so a click anywhere else on the card still selects the
     seat. That is the whole reason Printing needs no submode: the
     thing you touch is the thing you change. */
  if (printBy() === "seat") {
    /* One running number across the whole room and no group badges --
       the stack is a single sequence, so a number saying which group
       it belongs to would be answering a question nobody asked. */
    const run = roomRun(section);
    run.forEach((id, i) => {
      const card = drawn.cards[id];
      if (!card) return;
      const tag = el("span", "ordertag seat", String(i + 1));
      tag.title = `Prints ${i + 1} of ${run.length}. Drag onto another `
        + "seat to trade places; press twice to type a number.";
      card.appendChild(tag);
      const seat = seatById(section, id);
      const at = drawn.seats.find(s => s.id === id);
      holdBadge(tag, {
        id: id, kind: "order",
        swap: other => swapOrder(section, id, other),
        type: text => reorderRoomSeat(section, seat, parseInt(text, 10)),
      });
      if (at) drawn.badges.push({ id: id, kind: "order", el: tag,
                                  x: at.x, y: at.y });
    });
    return;
  }

  const line = printOrder(section);
  line.forEach((group, i) => {
    if (printBy() === "group") {
      const ids = (group.seats || []).filter(id => where[id]);
      if (ids.length) {
        const xs = ids.map(id => where[id][0]), ys = ids.map(id => where[id][1]);
        const tag = el("button", "ordertag group", String(i + 1));
        tag.type = "button";
        tag.title = `This group prints ${i + 1} of ${line.length}. `
          + "Click to change.";
        tint(tag, hueOf(section, group), chromaOf(group));
        /* Centred over the group, not tucked into its top left
           corner -- that is where the first seat's own number lives,
           and the two landed on top of each other. Centred, the big
           number is plainly about the table and the small ones are
           plainly about the chairs. */
        tag.style.left = ((Math.min(...xs) + Math.max(...xs)) / 2 - ox) + "px";
        tag.style.top = (Math.min(...ys) - CARD_H / 2 - 24 - oy) + "px";
        tag.title = `This group prints ${i + 1} of ${line.length}. `
          + "Drag onto another group to trade places; press twice to "
          + "type a number.";
        seatingCanvas().appendChild(tag);
        holdBadge(tag, {
          id: group.id, kind: "grouporder",
          swap: other => swapGroupOrder(section, group.id, other),
          type: text => reorderGroup(section, group, parseInt(text, 10)),
        });
        drawn.badges.push({
          id: group.id, kind: "grouporder", el: tag,
          x: (Math.min(...xs) + Math.max(...xs)) / 2,
          y: Math.min(...ys) - CARD_H / 2 - 24,
        });
      }
    }
    seatRun(section, group).forEach((id, j) => {
      const card = drawn.cards[id];
      if (!card) return;
      const tag = el("span", "ordertag seat", String(j + 1));
      tag.title = `Prints ${j + 1} of ${group.seats.length} within this `
        + "group. Drag onto another seat to trade places; press twice "
        + "to type a number.";
      card.appendChild(tag);
      const seat = seatById(section, id);
      const at = drawn.seats.find(s => s.id === id);
      holdBadge(tag, {
        id: id, kind: "order",
        swap: other => swapOrder(section, id, other),
        type: text => reorderSeat(section, group, seat, parseInt(text, 10)),
      });
      if (at) drawn.badges.push({ id: id, kind: "order", el: tag,
                                  x: at.x, y: at.y });
    });
  });
}

function swapOrder(section, aId, bId) {
  /* Two seats trade places in the stack. Whichever scale is in force:
     within the group when the order is by group, across the room when
     it is by seat. The numbers are what trade, so everything else
     keeps its place and only these two move. */
  const a = seatById(section, aId), b = seatById(section, bId);
  if (!a || !b) return;
  if (printBy() === "seat") {
    const run = roomRun(section);
    const i = run.indexOf(aId), j = run.indexOf(bId);
    if (i < 0 || j < 0) return;
    run[i] = bId; run[j] = aId;
    run.forEach((id, n) => { const s = seatById(section, id);
                             if (s) s.order = n + 1; });
  } else {
    const group = groupOfSeat(section)[aId];
    if (!group || groupOfSeat(section)[bId] !== group) {
      toast("Those two are in different groups, and the order is by "
            + "group. Trade places within one, or order by seat.");
      return;
    }
    const run = seatRun(section, group);
    const i = run.indexOf(aId), j = run.indexOf(bId);
    if (i < 0 || j < 0) return;
    run[i] = bId; run[j] = aId;
    run.forEach((id, n) => { const s = seatById(section, id);
                             if (s) s.spot = n + 1; });
  }
  renderSeating();
}

function swapGroupOrder(section, aId, bId) {
  const line = printOrder(section);
  const i = line.findIndex(g => g.id === aId);
  const j = line.findIndex(g => g.id === bId);
  if (i < 0 || j < 0) return;
  const swapped = line.slice();
  swapped[i] = line[j]; swapped[j] = line[i];
  swapped.forEach((g, n) => { g.order = n + 1; });
  renderSeating();
}

function swapVersions(section, aId, bId) {
  /* Trade two seats' papers. The versions move and nothing else does
     -- not the people, not the seat letters, not the print order.

     A seat with no version yet is still a legal end of a trade: the
     emptiness moves too, which is what lets an instructor pull a
     letter off a seat by swapping it with a blank one. */
  const a = seatById(section, aId), b = seatById(section, bId);
  if (!a || !b) return;
  const was = a.version || "";
  a.version = b.version || "";
  b.version = was;
  selectedChair = null;
  renderSeating();
}

async function spreadVersions(section) {
  /* Hand the letters out again, spaced as far apart as the room
     allows. The coloring runs on the server because `room.assign_
     versions` is where it lives and where the CLI calls it -- a
     second implementation here would agree with that one until one of
     them was improved. */
  try {
    const out = await api("/api/seating/versions", {
      room: seatingRoom,
      section: seatingSection,
      versions: (seatingRoom && seatingRoom.versions) || [],
    });
    seatingRoom = out.room;
    selectedChair = null;
    renderSeating();
    toast(out.note);
  } catch (err) { toast(err.message, true); }
}

/* When a badge was last pressed, and which one. The same two
   timestamps the group label uses, and for the same reason: the first
   press redraws, so the element the second press lands on is one the
   browser has never seen and `dblclick` never fires. */
let lastBadgeTap = { id: null, at: 0 };

function holdBadge(node, spec) {
  /* Every small thing written on the canvas behaves the same way:
     hover shows a hand, pressing and moving drags it, pressing twice
     retypes it.

     One function for the order numbers and the version letters,
     because they had grown two different answers to the same question
     -- one opened an editor on a single click, the other could not be
     edited at all -- and the group label had a third. This is the
     label's behaviour, generalised: the label keeps its own because
     what it drags to is anchors rather than other labels.

     `spec` is { id, kind, value, swap(otherId), type(text), pick } */
  node.classList.add("badge");
  node.onpointerdown = event => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (showing()) return;

    const now = Date.now();
    if (lastBadgeTap.id === spec.id && now - lastBadgeTap.at < 450) {
      lastBadgeTap = { id: null, at: 0 };
      editBadge(node, spec);
      return;
    }
    lastBadgeTap = { id: spec.id, at: now };
    dragBadge(event, node, spec);
  };
}

function dragBadge(event, node, spec) {
  /* Carry it to another badge of the same kind and the two trade.

     Nearest within reach rather than whatever is under the pointer:
     the badge being dragged is under the pointer, and a badge is a
     17px target that nobody can be asked to hit exactly. Same
     reasoning as dropping a name on a chair. */
  const start = [event.clientX, event.clientY];
  const home = [node.style.left, node.style.top, node.style.transform];
  const ox = drawn.box ? drawn.box.x : 0, oy = drawn.box ? drawn.box.y : 0;
  let moved = false, onto = null;

  const near = e => {
    const [cx, cy] = roomPoint(e);
    let best = null, gap = REACH;
    for (const other of drawn.badges) {
      if (other.kind !== spec.kind || other.id === spec.id) continue;
      const d = Math.hypot(other.x - cx, other.y - cy);
      if (d < gap) { gap = d; best = other; }
    }
    return best;
  };

  const move = e => {
    if (!moved
        && Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 4) return;
    if (!moved) {
      moved = true;
      node.classList.add("dragging");
      // Out of the card and onto the canvas, or it cannot be carried
      // past the edge of the card it sits in.
      seatingCanvas().appendChild(node);
    }
    const [cx, cy] = roomPoint(e);
    node.style.left = (cx - ox) + "px";
    node.style.top = (cy - oy) + "px";
    node.style.transform = "translate(-50%, -50%)";
    const found = near(e);
    if (found !== onto) {
      if (onto) onto.el.classList.remove("swapping");
      onto = found;
      if (onto) onto.el.classList.add("swapping");
    }
  };

  const drop = e => {
    node.removeEventListener("pointermove", move);
    node.removeEventListener("pointerup", drop);
    node.removeEventListener("pointercancel", drop);
    if (onto) onto.el.classList.remove("swapping");
    if (!moved) { if (spec.pick) spec.pick(); return; }
    const found = near(e);
    if (found) { spec.swap(found.id); return; }
    // Nowhere to go: put it back where it was rather than leaving it
    // wherever the hand stopped.
    [node.style.left, node.style.top, node.style.transform] = home;
    node.classList.remove("dragging");
    renderSeating();
  };

  try { node.setPointerCapture(event.pointerId); } catch (err) { /* fine */ }
  node.addEventListener("pointermove", move);
  node.addEventListener("pointerup", drop);
  node.addEventListener("pointercancel", drop);
}

function editBadge(node, spec) {
  /* Retyped where it lives, at its size and in its position.

     The badge is turned into its own editor rather than replaced by
     one: same element, same box, same corner of the same card, so
     nothing moves when the editing starts. The first draft swapped in
     a differently sized absolutely positioned input and the number
     jumped across the card.

     White with a ring in the group's color, which is what the label
     does -- the dark field it had before was the islands' color
     worn by something that is not an island. */
  const was = node.textContent;
  node.textContent = "";
  node.classList.add("editing");
  const input = el("input");
  input.type = "text";
  input.value = was;
  if (spec.kind === "order") input.inputMode = "numeric";
  node.appendChild(input);
  input.focus();
  input.select();
  let done = false;
  const settle = keep => {
    if (done) return;
    done = true;
    const typed = input.value.trim();
    if (keep && typed && typed !== was) spec.type(typed);
    else renderSeating();
  };
  input.onblur = () => settle(true);
  input.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); settle(true); }
    if (e.key === "Escape") { e.preventDefault(); settle(false); }
  };
}

function paintUpnext(section, where, ox, oy) {
  /* Light the current step, dim the ones already done, and -- in group
     mode -- make the whole group bigger.

     Bigger about the *group's* centre, not about each piece's own
     centre. A desk and its cards are siblings on the canvas, so
     scaling each in place would grow them all while leaving the cards
     sitting where they were, creeping inward as the desk got bigger.
     Moving each piece out by `(k - 1)` of its distance from the group
     centre and then scaling it is what makes the whole thing look
     like one object being brought forward. */
  const line = upnextOrder(section);
  const at = upnextWalk().at;
  const here = at < line.length ? line[at] : null;
  // Dimming the room when there is nobody to light would be dimming
  // it for nothing, which is why this is decided here and not at the
  // top of `drawRoom`, where the line has not been built yet.
  seatingCanvas().classList.toggle("hushed", Boolean(here));
  for (let i = 0; i < at; i += 1)
    for (const id of line[i].seats || [])
      if (drawn.cards[id]) drawn.cards[id].classList.add("been");
  if (!here) return;

  for (const id of here.seats || [])
    if (drawn.cards[id]) drawn.cards[id].classList.add("calling");

  if (upnextKind !== "group" || !here.group) return;
  const ids = (here.group.seats || []).filter(id => where[id]);
  if (!ids.length) return;
  const gx = ids.reduce((n, id) => n + where[id][0], 0) / ids.length - ox;
  const gy = ids.reduce((n, id) => n + where[id][1], 0) / ids.length - oy;
  const K = 1.22;
  const grow = (node, cx, cy, after) => {
    node.style.transform = `translate(${(K - 1) * (cx - gx)}px, `
      + `${(K - 1) * (cy - gy)}px) scale(${K})` + (after || "");
    node.classList.add("lifted-up");
  };
  /* The label is the one piece that was already using `transform` for
     something: `.pill` centres itself on its point with
     `translate(-50%, -50%)` rather than by subtracting half its width
     from `left`, because its width depends on how long the name is.
     Writing a transform over the top threw that away and dropped the
     label half its own size down and to the right -- which looked
     like the highlight moving the label, and was the highlight
     deleting the thing that put it where it was.

     Re-applied last in the list, so it happens first, with
     `transform-origin: 0 0` (in the stylesheet) so the chain is plain
     multiplication and the scale is about the point rather than about
     a corner that has already moved. */
  for (const id of ids) {
    const card = drawn.cards[id];
    if (card) grow(card, where[id][0] - ox, where[id][1] - oy);
  }
  for (const shape of shapesHolding(section, here.group)) {
    const wrap = drawn.shapes[shape.id];
    if (!wrap) continue;
    // After the scale, not before: the desk's own rotation has to stay
    // the last thing that happens to it or a turned desk shears.
    grow(wrap, shape.at[0] - ox, shape.at[1] - oy,
         shape.angle ? ` rotate(${shape.angle}deg)` : "");
  }
  // And the label, which is the one part that says *which* group this
  // is -- left behind at its ordinary size it read as a sticker on
  // something that had grown around it.
  const tag = drawn.labels.find(l => l.group === here.group);
  if (tag) grow(tag.el, tag.at[0], tag.at[1], " translate(-50%, -50%)");
}

function tint(node, hue, chroma) {
  // One hue in, three shades out -- see `.seatcard` and `.shape` in
  // seating.css. An ungrouped seat is the same three roles at zero
  // chroma, which is what makes the unseated rail consistent for free.
  node.style.setProperty("--h", hue === null ? 255 : hue);
  node.style.setProperty("--c", hue === null ? 0
    : (typeof chroma === "number" ? chroma : 1));
}

function chromaOf(group) {
  // Absent means the standard strength. Only a color chosen from the
  // picker writes one down, so every group drawn before the picker
  // existed keeps exactly the color it had.
  return group && typeof group.chroma === "number" ? group.chroma : 1;
}

function oklchOf(hex) {
  /* sRGB hex to an OKLCH hue and a chroma, because the picker speaks
     hex and the room speaks hue.

     The lightness that comes back is thrown away on purpose. A group's
     three shades are built at fixed lightnesses chosen so that a name
     is readable on the card and the card is visible on the paper; let
     the instructor set lightness and the first dark color anybody
     picks makes a table whose names cannot be read from the back of
     the room. So the picker chooses *which* color and *how vivid*,
     and the design system keeps deciding how light.

     The matrices are Bjorn Ottosson's sRGB-to-Oklab, which is the same
     conversion the browser does for the `oklch()` the stylesheet
     already uses -- so a color picked here and a color written in
     the stylesheet mean the same thing. */
  const n = parseInt(hex.slice(1), 16);
  const to = v => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const R = to((n >> 16) & 255), G = to((n >> 8) & 255), B = to(n & 255);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const c = Math.sqrt(a * a + b * b);
  let h = Math.atan2(b, a) * 180 / Math.PI;
  if (h < 0) h += 360;
  /* 0.155 is the chroma of the solid shade in the stylesheet, so a
     color as vivid as the built-in ones comes back as 1. A grey comes
     back near 0 and stays grey, which is honest: the room already uses
     grey to mean "no group", and a group that chose it will look like
     one. */
  return { hue: h, chroma: Math.min(1.4, Math.round(c / 0.155 * 100) / 100) };
}

function hexOf(hue, chroma) {
  /* The other way, well enough to seed the picker with the color the
     group already has. Oklab to linear sRGB, then gamma and clamp --
     an out-of-gamut color clips, which for a seed value is fine. */
  const L = 0.585, C = 0.155 * chroma, r = hue * Math.PI / 180;
  const a = C * Math.cos(r), b = C * Math.sin(r);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  const out = [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ].map(v => {
    const g = v <= 0.0031308 ? 12.92 * v
                             : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055;
    return Math.min(255, Math.max(0, Math.round(g * 255)));
  });
  return "#" + out.map(v => v.toString(16).padStart(2, "0")).join("");
}

function fillCard(card, who, version, wide, cap) {
  if (who) {
    /* `cap` because `nameSize` only answers "how wide". A short name
       takes the largest size that fits across, which is right in a
       card 54 tall and wrong in the rail's, where 32px of "f" is
       taller than the card. The room has no cap; the rail does. */
    const size = Math.min(nameSize(who.top, wide || CARD_W),
                          cap || Infinity);
    const top = el("div", "top", who.top);
    top.style.fontSize = size + "px";
    card.appendChild(top);
    if (who.bottom) {
      const bottom = el("div", "bottom", who.bottom);
      // Always clearly the lesser of the two: a long first name shrinks
      // to 13, and a surname also at 13 beside it stops reading as
      // "first name, then surname" at all.
      bottom.style.fontSize = Math.max(NAME_SECOND_SMALLEST, Math.min(13, size - 3)) + "px";
      card.appendChild(bottom);
    }
    card.title = who.full;
  }
  if (version) card.appendChild(el("span", "ver", version));
}

// --------------------------------------------------------- group labels --

function shapesHolding(section, group) {
  const mine = new Set(group.seats || []);
  return (section.shapes || []).filter(
    s => (s.seats || []).some(seat => mine.has(seat.id)));
}

function anchorsFor(section, groupId) {
  /* Every anchor on every desk this group sits at, with the one
     currently in use marked. A group spanning two desks gets both
     sets, because either is an honest place for its label. */
  const group = groupsOf(section).find(g => g.id === groupId);
  if (!group) return [];
  const at = group.label_at;
  const out = [];
  for (const shape of shapesHolding(section, group)) {
    if (!seatingState.shapes[shape.kind]) continue;
    const [w, h] = shapeSize(shape);
    for (const key of Object.keys(ANCHORS)) {
      const [fx, fy] = ANCHORS[key];
      // Turned and sized with the desk, so an anchor stays on the
      // corner it names however the desk is standing.
      const [dx, dy] = spin(fx * w, fy * h, shape.angle || 0);
      out.push({
        shape: shape.id, anchor: key,
        x: shape.at[0] + dx,
        y: shape.at[1] + dy,
        on: Boolean(at) && at.shape === shape.id && at.anchor === key,
      });
    }
  }
  return out;
}

function labelPoint(section, group, ids, where) {
  /* Where the label goes. An anchor if one has been set and the desk
     it names is still there; otherwise the middle of the group's
     seats, which is the centre of a table or the gap between desks
     that belong together.

     Unless the middle is where somebody is sitting. A table of one
     puts its centre exactly on the one card and a row of three puts it
     on the middle one, so the label covered a name. When that happens
     it drops below the group instead -- a default, not a rule, and
     overridden the moment an anchor is chosen. */
  if (group.label_at) {
    const spot = anchorsFor(section, group.id).find(
      a => a.shape === group.label_at.shape
        && a.anchor === group.label_at.anchor);
    if (spot) return [spot.x, spot.y];
  }
  const xs = ids.map(id => where[id][0]);
  const ys = ids.map(id => where[id][1]);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  let y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const onSomebody = ids.some(id =>
    Math.abs(where[id][0] - x) < CARD_W * 0.55
    && Math.abs(where[id][1] - y) < CARD_H * 0.55);
  if (onSomebody) y = Math.max(...ys) + CARD_H / 2 + 15;
  return [x, y];
}

/* When a label was last pressed, and which one. A double click cannot
   be read off the `dblclick` event here: the first click selects the
   group, the group's pill is redrawn as a new element, and the second
   click lands on something the browser has never seen before -- so
   `dblclick` never fires. Two timestamps are what is left. */
let lastLabelTap = { id: null, at: 0 };

function dragLabel(event, tag, section, group, ids, where) {
  /* Click selects; a second click renames; dragging moves the label to
     an anchor. The anchors are on screen by the time a drag is
     possible, because selecting is what put them there -- which is
     why there is no anchor picker in the strip. */
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  if (projecting() || seatingMode === "upnext") return;

  const now = Date.now();
  if (lastLabelTap.id === group.id && now - lastLabelTap.at < 450) {
    lastLabelTap = { id: null, at: 0 };
    renameOnCanvas(tag, group);
    return;
  }
  lastLabelTap = { id: group.id, at: now };

  // Up for the length of the gesture: it is what puts the anchors on
  // screen and takes the resize handles off.
  placingLabel = true;
  if (!isSelected(group, null)) choose(group, null);
  else renderSeating();

  // `choose` re-drew, so the element under the pointer is a new one.
  const live = (drawn.labels.find(l => l.group.id === group.id) || {}).el || tag;
  const spots = anchorsFor(section, group.id);
  const ox = drawn.box ? drawn.box.x : 0, oy = drawn.box ? drawn.box.y : 0;
  const start = [event.clientX, event.clientY];
  let moved = false, best = null;

  const nearest = (cx, cy) => {
    let near = Infinity, found = null;
    for (const spot of spots) {
      const d = Math.hypot(spot.x - cx, spot.y - cy);
      if (d < near) { near = d; found = spot; }
    }
    return found;
  };

  const place = e => {
    if (!moved
        && Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 4) return;
    moved = true;
    live.classList.add("dragging");
    /* Under the cursor, exactly, the whole way. It used to jump to
       the nearest anchor as soon as it was near one, which made the
       label feel like it was being taken off you. It goes to the
       anchor when you let go, not before. */
    const [cx, cy] = roomPoint(e);
    live.style.left = (cx - ox) + "px";
    live.style.top = (cy - oy) + "px";
    best = nearest(cx, cy);
    for (const dot of document.querySelectorAll("#canvas .anchor"))
      dot.classList.remove("near");
    if (best) {
      // By name, not by index: the dots live inside their own desks,
      // so document order is desk order and not spot order.
      const dot = document.querySelector(
        `#canvas .anchor[data-spot="${best.shape}:${best.anchor}"]`);
      if (dot) dot.classList.add("near");
    }
  };

  const finish = commit => {
    live.onpointermove = live.onpointerup = live.onpointercancel = null;
    placingLabel = false;
    if (!moved) {
      live.classList.remove("dragging");
      renderSeating();            // take the anchors back off
      return;
    }
    if (!commit || !best) { live.classList.remove("dragging"); renderSeating(); return; }

    /* Fly home rather than appear there. The anchor it chose is a
       guess about what was meant, and watching the label travel the
       last few pixels is what tells you which guess it made. */
    group.label_at = { shape: best.shape, anchor: best.anchor };
    live.classList.remove("dragging");
    live.classList.add("homing");
    live.style.left = (best.x - ox) + "px";
    live.style.top = (best.y - oy) + "px";
    let done = false;
    const land = () => {
      if (done) return;
      done = true;
      renderSeating();
    };
    live.addEventListener("transitionend", land, { once: true });
    setTimeout(land, 260);      // in case the move was zero and nothing ran
  };

  live.setPointerCapture(event.pointerId);
  live.onpointermove = place;
  live.onpointerup = () => finish(true);
  live.onpointercancel = () => finish(false);
}

// ------------------------------------------------------------ selection --

function isSelected(group, shape) {
  /* A band of more than one thing *is* the selection, and nothing
     else is. Asked here rather than at each of the four places that
     draw a selection, because the answer has to be the same at all
     of them: a desk was showing its own ring, its own handles and
     the band's highlight at once, and the two rings had different
     geometry so it looked like two different selections of the same
     thing. */
  if (banded.length > 1) return false;
  if (!selected) return false;
  if (selected.kind === "group")
    return Boolean(group) && group.id === selected.id;
  return Boolean(shape) && shape.id === selected.id;
}

function addToBand(event, id) {
  /* Ctrl-click (cmd on a Mac) adds to, or takes out of, the same
     selection a dragged rectangle makes -- so the two ways of
     choosing several things agree, and the strip that appears for a
     band appears for this too.

     Returns whether it handled the press, so each gesture can hand
     over before it starts a drag. */
  if (!event.ctrlKey && !event.metaKey) return false;
  if (!bandKind() || !id) return false;
  event.preventDefault();
  event.stopPropagation();
  /* Whatever single thing was chosen comes along, or ctrl-clicking a
     second desk would appear to *lose* the first. */
  if (banded.length === 0 && selected && selected.id && selected.id !== id)
    banded = [selected.id];
  const at = banded.indexOf(id);
  if (at >= 0) banded.splice(at, 1);
  else banded.push(id);
  selected = banded.length === 1 ? { kind: bandKind() === "group"
                                       ? "group" : "shape", id: banded[0] }
                                 : null;
  if (banded.length === 1) banded = [];
  renderSeating();
  return true;
}

function choose(group, shape) {
  /* A table belongs to its group when it has one: what the instructor
     cares about is the group, and the shape is how it is drawn. A desk
     in no group selects itself, which is the rule the print order
     already uses -- a seat in no group is a group of one. */
  /* Clicking a thing selects it, and clicking it again does nothing.
     It used to toggle, which read as "I clicked a desk and nothing
     happened" the moment that desk was already chosen -- most often
     straight after switching mode, when the last mode had left it
     selected. Clearing is the paper, or Escape; that is one gesture
     for one job, and the way every canvas editor does it. */
  selected = group ? { kind: "group", id: group.id }
           : shape ? { kind: "shape", id: shape.id } : null;
  renderSeating();
}

function groupFor(section, shape) {
  /* The group a desk belongs to, whatever the mode was asking about.
     Selecting in Groups and Seats yields a shape and in People a
     group, and the strip wants the same thing either way -- it used
     to show different things depending on which, which read as the
     island being inconsistent. It was. */
  if (!shape) return null;
  const mine = new Set((shape.seats || []).map(s => s.id));
  return groupsOf(section).find(
    g => (g.seats || []).some(id => mine.has(id))) || null;
}

function drawStrip(section) {
  /* One thin strip, the same in every mode: whose it is, what it is
     called, how many seats, where it prints. What changes between
     modes is one button at the right-hand end, because what changes
     between modes is what you are about to do, not what you are
     looking at.

     An earlier draft showed a group's color and name in People and a
     desk's kind and chair-count in Desks, so the island rearranged
     itself when you changed mode and sometimes lost the controls you
     had just been using. */
  const strip = document.getElementById("seat-strip");
  strip.textContent = "";
  strip.classList.remove("upnextstrip");
  if (upnext) { drawUpNext(strip, section); return; }

  /* A seat is selected, so the strip describes a seat.

     Two states, one shown at a time, rather than one strip carrying
     both. A seat and a group are different selections, and a strip
     that described both at once would either be twice as long or
     rearrange itself -- and rearranging is the thing this strip was
     built not to do. Which one you get is decided by what you
     clicked, which is the only thing that could decide it. */
  /* Several things at once. Its own state, because what you can say
     about four groups is not what you can say about one -- there is
     no name to rename, no color that is theirs, no single place in
     the order. What is left is how many, and what can be done to all
     of them. */
  if (banded.length > 1) { drawBandStrip(strip, section); return; }

  const seatPick = selectedChair
    ? (section.shapes || []).reduce((found, s) => found
        || (s.seats || []).find(x => x.id === selectedChair), null)
    : null;
  if (seatPick) { drawSeatStrip(strip, section, seatPick); return; }

  let group = selected && selected.kind === "group"
    ? groupsOf(section).find(g => g.id === selected.id) : null;
  let shape = selected && selected.kind === "shape"
    ? (section.shapes || []).find(s => s.id === selected.id) : null;
  if (!group) group = groupFor(section, shape);
  if (!shape && group) shape = shapesHolding(section, group)[0] || null;

  if (!group && !shape) {
    /* Nothing chosen. In Printing that is not nothing to say: the
       print plan is what you are looking at when you are not looking
       at any one part of it, and this is the surface that answers
       "what am I looking at". Everywhere else an empty selection
       really is nothing, and the strip goes away. */
    if (seatingMode === "printing") { drawPlanStrip(strip, section); return; }

    strip.hidden = true;
    return;
  }
  strip.hidden = false;

  if (group) {
    // One dot that opens the swatches, rather than six always on
    // show: the strip has to stay one row at 515px.
    const dot = el("button", "swatch");
    dot.type = "button";
    dot.id = "seat-swatch";
    dot.dataset.group = group.id;     // `drawHues` reads whose it is
    dot.title = "Color";
    tint(dot, hueOf(section, group), chromaOf(group));
    dot.onclick = e => { e.stopPropagation(); toggleHues(section, group); };
    strip.appendChild(dot);

    // The heading is the label; clicking it renames.
    const name = el("span", "sname", group.label || "(no label)");
    name.title = "Click to rename";
    name.onclick = () => renameGroup(name, group);
    strip.appendChild(name);

    /* Glued, so offer the way back. Only when it actually spans
       more than one desk -- an ordinary group has nothing to split
       and the button would be a dead control on every strip. */
    if (shapesOfGroup(section, group).length > 1) {
      const cut = el("button", "ibtn tiny");
      cut.type = "button";
      cut.title = "Give each desk its own group again";
      cut.appendChild(svgIcon(ICON.split));
      cut.onclick = () => splitGroup(section, group);
      strip.appendChild(cut);
    }

    strip.appendChild(el("span", "isep"));
    strip.appendChild(count("chair", (group.seats || []).length,
                            "Seats in this group"));

    /* Where it prints, and you can type a new one.

       Both numbers are a glyph and a value now, and both glyphs are
       ones the mode rail already taught: the Seats icon for seats, the
       Order icon for the print order. "4 seats" beside a "1/7" chip
       was a sentence beside a badge -- two ways of saying a number
       sitting next to each other, which is most of what made the strip
       look assembled rather than designed. */
    /* Only while the stack is ordered by group.

       By seat there is no such thing as this group's place -- the
       stack crosses tables, and a group's position in it is not a
       number that exists. Offering one to edit would be offering to
       set something nothing reads. */
    if (printBy() === "seat") return;
    const line = printOrder(section);
    const at = line.indexOf(group) + 1;
    const ord = count("printer", at + "/" + line.length,
                      group.order === null || group.order === undefined
                        ? `Prints ${at} of ${line.length}, after everything `
                          + "with a chosen place. Click to choose one."
                        : `Prints ${at} of ${line.length}. Click to change.`);
    ord.classList.add("typable");
    ord.onclick = () => editOrder(ord, section, group, at);
    strip.appendChild(ord);
  } else {
    const spec = seatingState.shapes[shape.kind];
    strip.appendChild(el("span", "sname", (spec && spec.label) || shape.kind));
    strip.appendChild(el("span", "isep"));
    strip.appendChild(count("chair", (shape.seats || []).length,
                            "Seats on this desk"));
  }

  /* The actions, after a divider. Two line-art glyphs in the same
     weight as each other: duplicate used to sit beside a typographic
     X, which is "close" from a different vocabulary standing where a
     verb should be. */
  const acts = [];
  if (seatingMode === "groups" && group && shape)
    acts.push(["copy", "Another group like this one",
               () => duplicateGroup(section, group)]);
  if (seatingMode === "groups" && shape)
    acts.push(["trash", "Remove this group",
               () => removeShape(section, shape)]);
  if (acts.length) strip.appendChild(el("span", "isep"));
  for (const [icon, why, go] of acts) {
    const b = el("button", "ibtn tiny");
    b.type = "button";
    b.title = why;
    b.appendChild(svgIcon(ICON[icon]));
    b.onclick = go;
    strip.appendChild(b);
  }
}

function drawPlanStrip(strip, section) {
  /* The print plan: how the stack is ordered, and the things you can
     ask the room to do to it.

     Here rather than in an island of its own because it is contextual
     -- it belongs to Printing and to nothing else -- and this is the
     contextual surface. An options bar, in the sense Illustrator has
     meant since 1997. */
  /* Only while numbering by clicking. The strip is an infobox, and
     for as long as the quasimode is running the thing worth saying is
     how far through it is -- which is a fact about what is happening
     rather than a control. Everything that used to be here was a
     setting or a command and has gone where those belong. */
  if (!numbering) { strip.hidden = true; return; }
  strip.hidden = false;
  strip.classList.add("planstrip");

  const total = printBy() === "group"
    ? groupsOf(section).length : drawn.seats.length;
  const head = el("span", "scount");
  head.appendChild(svgIcon(ICON.printer));
  strip.appendChild(head);
  strip.appendChild(el("span", "sname flat", walking
    ? (printBy() === "group" ? "Draw past the groups in order"
                           : "Draw past the seats in order")
    : (printBy() === "group" ? "Click the groups in order"
                           : "Click the seats in order")));
  strip.appendChild(el("span", "smeta upcount",
                       numbering.taken.length + "/" + total));
  strip.appendChild(el("span", "isep"));
  if (walking) {
    /* Done, not "let go". The route is several strokes with lifts
       between them, so releasing cannot be what finishes it -- the
       first gap would end the walk half a room early. */
    const done = el("button", "ibtn tiny key", "Done");
    done.type = "button";
    done.title = "Use the route as drawn. Anything the line missed "
      + "keeps the order it had, after everything the line found.";
    done.onclick = () => stopNumbering(true);
    strip.appendChild(done);
  }
  const stop = el("button", "ibtn tiny", "Cancel");
  stop.type = "button";
  stop.title = "Leave the order as it was. Escape does it too.";
  stop.onclick = () => stopNumbering(false);
  strip.appendChild(stop);
}

function drawBandStrip(strip, section) {
  strip.hidden = false;
  const kind = bandKind();
  const what = kind === "seat" ? "seat" : "group";
  strip.appendChild(el("span", "scount sname flat",
                       banded.length + " " + what + "s"));
  strip.appendChild(el("span", "isep"));

  const go = el("button", "ibtn tiny");
  go.type = "button";
  go.title = "Forget this selection";
  go.textContent = "\u2715";
  go.onclick = () => { banded = []; renderSeating(); };

  /* Glue, which only groups have: a seat belongs to a group
     already, so merging a handful of seats would mean nothing. */
  if (kind === "group" && banded.length > 1) {
    const glue = el("button", "ibtn tiny");
    glue.type = "button";
    glue.title = `Make these ${banded.length} one group: one label, `
      + "one colour, one set of handles. The desks do not move";
    glue.appendChild(svgIcon(ICON.merge));
    glue.onclick = () => mergeBanded(section);
    strip.appendChild(glue);
  }

  const kill = el("button", "ibtn tiny");
  kill.type = "button";
  kill.title = kind === "seat"
    ? `Take these ${banded.length} seats away; anybody in them goes `
      + "back on the unseated list"
    : `Remove these ${banded.length} groups and every seat on them`;
  kill.appendChild(svgIcon(ICON.trash));
  kill.onclick = () => removeBanded(section);
  strip.appendChild(kill);
  strip.appendChild(go);
}

function mergeBanded(section) {
  const kept = mergeGroups(section, banded.slice());
  if (!kept) return;
  banded = [];
  selected = { kind: "group", id: kept.id };
  renderSeating();
  toast("Merged. Split from the strip to undo it.");
}

function mergeGroups(section, ids) {
  /* The twin of `room.merge_groups`. Kept in step by
     `TestGluingGroupsTogether`, which exercises the Python; this is
     the same four rules and no others.

     The survivor is whichever printed first, so the merged group
     lands where the earliest of its parts was. */
  const all = groupsOf(section);
  const want = new Set(ids);
  const picked = all.filter(g => want.has(g.id));
  if (picked.length < 2) return null;
  picked.sort((a, b) => (a.order == null) - (b.order == null)
                        || (a.order || 0) - (b.order || 0));
  const keep = picked[0];
  const seats = (keep.seats || []).slice();
  for (const other of picked.slice(1))
    for (const sid of other.seats || [])
      if (!seats.includes(sid)) seats.push(sid);
  keep.seats = seats;
  const gone = new Set(picked.slice(1).map(g => g.id));
  section.groups = all.filter(g => !gone.has(g.id));
  renumberGroups(section);
  return keep;
}

function splitGroup(section, group) {
  /* One group per desk. The original keeps its id, label and colour
     and takes the desk its first seat is on; the rest are new, in
     the same colour so the eye can follow what happened. */
  const all = groupsOf(section);
  const runs = new Map();
  for (const shape of section.shapes || [])
    for (const seat of shape.seats || [])
      if ((group.seats || []).includes(seat.id))
        runs.set(shape.id, (runs.get(shape.id) || []).concat(seat.id));
  if (runs.size < 2) return;

  const used = new Set(all.map(g => g.id));
  let at = all.indexOf(group), made = 0, first = true;
  for (const [, seats] of runs) {
    if (first) { group.seats = seats; first = false; continue; }
    let n = 1;
    while (used.has(`${group.id}-${n}`)) n += 1;
    const id = `${group.id}-${n}`;
    used.add(id);
    made += 1;
    const born = { id: id, label: `Table ${all.length + made}`,
                   seats: seats, order: null };
    for (const field of ["hue", "chroma"])
      if (group[field] !== undefined) born[field] = group[field];
    at += 1;
    all.splice(at, 0, born);
  }
  renumberGroups(section);
  selected = { kind: "group", id: group.id };
  renderSeating();
  toast(`Split into ${runs.size}.`);
}

function renumberGroups(section) {
  const placed = groupsOf(section).filter(g => g.order != null);
  placed.sort((a, b) => a.order - b.order);
  placed.forEach((g, i) => { g.order = i + 1; });
}

function shapesOfGroup(section, group) {
  return group ? shapesHolding(section, group) : [];
}

function removeBanded(section) {
  /* The same removal `removeShape` and `removeChair` do, but once
     for the whole catch: those two each render and each toast, so a
     loop over them would redraw the room eight times and say
     "2 people are back on the unseated list" four times over. */
  const kind = bandKind();
  const ids = new Set(banded);
  if (!ids.size) return;
  let gone = new Set(), standing = 0;

  if (kind === "seat") {
    for (const shape of section.shapes || [])
      for (const seat of shape.seats || [])
        if (ids.has(seat.id)) { gone.add(seat.id);
                                if (seat.student) standing += 1; }
    for (const shape of section.shapes || [])
      shape.seats = (shape.seats || []).filter(s => !gone.has(s.id));
  } else {
    const doomed = groupsOf(section).filter(g => ids.has(g.id));
    const shapes = new Set();
    for (const group of doomed)
      for (const shape of shapesHolding(section, group)) shapes.add(shape);
    for (const shape of shapes)
      for (const seat of shape.seats || []) {
        gone.add(seat.id);
        if (seat.student) standing += 1;
      }
    section.shapes = (section.shapes || []).filter(s => !shapes.has(s));
  }

  for (const group of groupsOf(section))
    group.seats = (group.seats || []).filter(id => !gone.has(id));
  // A group with nothing left in it is not a group.
  section.groups = groupsOf(section).filter(g => (g.seats || []).length);
  banded = [];
  selected = null;
  selectedChair = null;
  renderSeating();
  if (standing)
    toast(standing + (standing === 1 ? " person is" : " people are")
          + " back on the unseated list.");
}

function drawSeatStrip(strip, section, seat) {
  strip.hidden = false;   // the caller returns before its own line
  /* Which seat this is, and whose table it is on.

     The group is here because "seat C" means nothing without it, but
     it is a fact rather than a control: same dot and same name as the
     group strip, with the hover shade and the cursor taken away. That
     is the distinction the strip already draws between `scount` and
     `scount.typable`, so it is one the window has taught once
     already and does not have to teach again. */
  const shape = (section.shapes || [])
    .find(s => (s.seats || []).some(x => x.id === seat.id));
  const group = groupFor(section, shape);

  const dot = el("span", "swatch flat");
  tint(dot, hueOf(section, group), chromaOf(group));
  dot.title = group ? "On " + (group.label || "an unnamed group")
                    : "Not in any group";
  strip.appendChild(dot);
  if (group)
    strip.appendChild(el("span", "sname flat", group.label || "(no label)"));

  /* A bold D and a bold C side by side say nothing about which is
     which. A chair before the first and a printer before the second
     is the whole explanation, and it is the same pairing the canvas
     uses -- the letter on the card is the seat, the letter in the
     circle is the paper. */
  strip.appendChild(el("span", "isep"));
  const seatBit = el("span", "scount");
  seatBit.title = "This seat's letter, counted clockwise from the top "
    + "left of its group";
  seatBit.appendChild(svgIcon(ICON.chair));
  seatBit.appendChild(el("span", "seatletter", drawn.slots[seat.id] || "?"));
  strip.appendChild(seatBit);

  if (seat.version) {
    const printBit = el("span", "scount typable");
    printBit.title = "The version that prints for this seat. Click to change";
    printBit.appendChild(svgIcon(ICON.printer));
    const v = el("span", "vchip", seat.version);
    tint(v, hueOf(section, group), chromaOf(group));
    printBit.appendChild(v);
    printBit.onclick = () => editVersion(printBit, section, seat);
    strip.appendChild(printBit);
  }

  /* Where this seat comes in the stack -- but only when the stack is
     ordered by seat, because that is the only plan in which a single
     seat has a place of its own. By group a seat's position is its
     group's, and the group strip is where that is said. */
  if (printBy() === "seat") {
    const run = roomRun(section);
    const at = run.indexOf(seat.id) + 1;
    if (at > 0) {
      const spot = count("howmany", at + "/" + run.length,
                         `Prints ${at} of ${run.length}. Click to change`);
      spot.classList.add("typable");
      spot.onclick = () => editRoomSpot(spot, section, seat, at);
      strip.appendChild(el("span", "isep"));
      strip.appendChild(spot);
    }
  }

  if (shape) {
    strip.appendChild(el("span", "isep"));
    const kill = el("button", "ibtn tiny");
    kill.type = "button";
    kill.title = seat.student
      ? "Take this seat away; they go back on the unseated list"
      : "Take this seat away";
    kill.appendChild(svgIcon(ICON.trash));
    kill.onclick = () => removeChair(section, shape, seat);
    strip.appendChild(kill);
  }
}

function editVersion(node, section, seat) {
  /* Type a version letter. Validated against the room's own list,
     because a letter nothing prints is worse than no change: the
     chart would name a version the build has never heard of. */
  const letters = (seatingRoom && seatingRoom.versions) || [];
  const input = el("input", "srename sorder");
  input.type = "text";
  input.value = seat.version || "";
  input.size = 2;
  node.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const settle = keep => {
    if (done) return;
    done = true;
    const want = input.value.trim().toUpperCase();
    if (keep && want && letters.includes(want)) seat.version = want;
    else if (keep && want)
      toast(`There is no version ${want}. The room has `
            + letters.join(", ") + ".", true);
    renderSeating();
  };
  input.onblur = () => settle(true);
  input.onkeydown = e => {
    if (e.key === "Enter") { e.preventDefault(); settle(true); }
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); settle(false);
    }
  };
}

function editRoomSpot(node, section, seat, now) {
  /* Type a place in the whole-room stack. The same remove-and-insert
     `reorderSeat` and `reorderGroup` use, so there is one rule for
     "put it here" and no arithmetic on the numbers to get wrong. */
  const input = el("input", "srename sorder");
  input.type = "text";
  input.inputMode = "numeric";
  input.value = String(now);
  node.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const settle = keep => {
    if (done) return;
    done = true;
    const want = parseInt(input.value, 10);
    if (keep && Number.isFinite(want)) reorderRoomSeat(section, seat, want);
    else renderSeating();
  };
  input.onblur = () => settle(true);
  input.onkeydown = e => {
    if (e.key === "Enter") { e.preventDefault(); settle(true); }
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); settle(false);
    }
  };
}

function count(icon, value, why) {
  /* A glyph and a number. The one shape every fact in the strip
     takes, so two of them side by side read as two facts rather than
     as a label and a badge. */
  const box = el("span", "scount");
  box.title = why;
  box.appendChild(svgIcon(ICON[icon]));
  box.appendChild(el("span", "num", String(value)));
  return box;
}

function printOrder(section) {
  /* Every group, in the order the papers come out: the ones with a
     chosen place first, by place, then anything unplaced in the order
     it was drawn.

     That is `room.ordered_groups`' rule, written on this side so the
     strip can show a position for a group that has not chosen one.
     Such a group still prints somewhere, and saying where is more use
     than a dash saying it has no opinion. */
  const all = groupsOf(section);
  const has = g => g.order !== null && g.order !== undefined;
  return all.filter(has).sort((a, b) => a.order - b.order)
            .concat(all.filter(g => !has(g)));
}

function roomRun(section) {
  /* Every seat in the room, in the order the stack comes out when the
     order is by seat rather than by group.

     Seeded from the by-group plan -- group by group, and within each
     group by its own run -- so switching between the two plans starts
     from the answer you already had rather than from nothing. `order`
     overrides it once a seat has been moved, the same way `spot` does
     inside a group. */
  const seeded = [];
  for (const group of printOrder(section))
    for (const id of seatRun(section, group)) seeded.push(id);
  const given = id => {
    const seat = seatById(section, id);
    return seat && typeof seat.order === "number" ? seat.order : Infinity;
  };
  return seeded.sort((a, b) =>
    (given(a) - given(b)) || (seeded.indexOf(a) - seeded.indexOf(b)));
}

function reorderRoomSeat(section, seat, want) {
  const run = roomRun(section).filter(id => id !== seat.id);
  const at = Math.min(Math.max(1, Math.round(want)), run.length + 1) - 1;
  run.splice(at, 0, seat.id);
  run.forEach((id, i) => {
    const s = seatById(section, id);
    if (s) s.order = i + 1;
  });
  renderSeating();
}

function seatRun(section, group) {
  /* A group's seats in the order its papers come off the stack.

     By `spot` where one has been set, and by seat letter otherwise --
     so a group nobody has touched prints clockwise from its top left,
     which is the order somebody handing them out would walk anyway.
     Deriving the default rather than writing it down is what keeps a
     room that has never been reordered free of numbers to maintain. */
  const ids = (group.seats || []).filter(id => drawn.cards[id]);
  const letter = id => {
    const at = ALPHABET.indexOf(drawn.slots[id] || "");
    return at < 0 ? ALPHABET.length : at;
  };
  const spot = id => {
    const seat = seatById(section, id);
    return seat && typeof seat.spot === "number" ? seat.spot : Infinity;
  };
  return ids.sort((a, b) => (spot(a) - spot(b)) || (letter(a) - letter(b)));
}

function seatById(section, id) {
  for (const shape of section.shapes || [])
    for (const seat of shape.seats || []) if (seat.id === id) return seat;
  return null;
}

function reorderSeat(section, group, seat, want) {
  /* Same rule as moving a group: take it out of the run, put it back
     where asked, number what is left 1..N. One rule for both
     directions, and no arithmetic on the numbers to get wrong. */
  const run = seatRun(section, group).filter(id => id !== seat.id);
  const at = Math.min(Math.max(1, Math.round(want)), run.length + 1) - 1;
  run.splice(at, 0, seat.id);
  run.forEach((id, i) => {
    const s = seatById(section, id);
    if (s) s.spot = i + 1;
  });
  renderSeating();
}

function reorderGroup(section, group, want) {
  /* Move a group to a position, and number everything 1..N.

     One rule for both directions. Take it out of the line, put it back
     at the place asked for, renumber: moving 5 to 3 pushes the old 3
     and 4 down one, and moving 1 to 3 pulls the old 2 and 3 up one,
     with no second case to write. That is what "drag it there" means,
     and doing it by remove-and-insert rather than by arithmetic on the
     numbers is why there is no off-by-one to get wrong.

     Everything comes out numbered, including groups that had no place
     before -- they were already going to print after the placed ones,
     so writing that down changes nothing about the paper and leaves
     the sequence with no gaps for the next edit to reason about. */
  const rest = printOrder(section).filter(g => g !== group);
  const at = Math.min(Math.max(1, Math.round(want)), rest.length + 1) - 1;
  rest.splice(at, 0, group);
  rest.forEach((g, i) => { g.order = i + 1; });
  renderSeating();
}

function editOrder(node, section, group, now) {
  /* Type a position. Same shape as renaming the label: the value is
     already on screen, so a dialog would be a second copy of it. */
  const input = el("input", "srename sorder");
  input.type = "text";
  input.inputMode = "numeric";
  input.value = String(now);
  node.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const settle = keep => {
    if (done) return;
    done = true;
    const want = parseInt(input.value, 10);
    if (keep && Number.isFinite(want)) reorderGroup(section, group, want);
    else renderSeating();
  };
  input.onblur = () => settle(true);
  input.onkeydown = e => {
    if (e.key === "Enter") { e.preventDefault(); settle(true); }
    // Escape stops here, or the view reads it as "clear the selection"
    // and the strip goes away mid-edit.
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); settle(false);
    }
  };
}

// ------------------------------------------------- desks and chairs --

function freshId(prefix, taken) {
  let n = 1;
  while (taken.has(prefix + n)) n += 1;
  return prefix + n;
}

function addShape(section, kind, where) {
  /* A new desk, built from the palette the server sent rather than
     from a copy of the anchors kept here. `room.SHAPES` stays the one
     definition of where chairs go on a table. */
  const spec = seatingState.shapes[kind];
  if (!spec) return;
  const shapes = section.shapes || (section.shapes = []);
  const usedShapes = new Set();
  const usedSeats = new Set();
  for (const sec of seatingRoom.sections || [])
    for (const s of sec.shapes || []) {
      usedShapes.add(s.id);
      for (const seat of s.seats || []) usedSeats.add(seat.id);
    }
  const id = freshId("d", usedShapes);

  /* Where it was let go, if it was dragged out; otherwise the middle
     of what is on screen, so a click drops it where you are looking
     rather than at the room's origin. */
  const area = drawn.box || { x: 0, y: 0, w: 800, h: 600 };
  const aim = where || [area.x + area.w / 2, area.y + area.h / 2];
  const at = clampShape(section, spec, aim[0], aim[1]);
  const shape = { id: id, kind: kind, at: at, seats: [] };
  (spec.seats || []).forEach((offset, i) => {
    const sid = freshId(id + "-", usedSeats) + "";
    usedSeats.add(sid);
    shape.seats.push({ id: sid, at: offset.slice(), student: "",
                       version: "" });
  });
  shapes.push(shape);

  /* And a group to go with it. A desk without one has no color, no
     label and no place in the print order, so the strip had nothing
     to show and fell back to "table, 2 by 2 — 4 chairs" — which is
     why a new desk could not be colored or named while an old one
     could. Every desk arrives as a group of its own; merging two is
     a separate question. */
  const taken = new Set(groupsOf(section).map(g => g.id));
  const groups = section.groups || (section.groups = []);
  groups.push({
    id: freshId("g", taken),
    label: "Table " + (groups.length + 1),
    seats: shape.seats.map(s => s.id),
    order: null,
  });

  selected = { kind: "shape", id: id };
  renderSeating();
}

function freeSpotFor(section, shapes) {
  /* Where to put a copy of these shapes: beside the original if there
     is room, otherwise the first clear place on a widening ring.

     Bounding rectangles and a short search, not real packing. There
     are a few dozen desks in a classroom, the answer only has to be
     "not on top of something", and the instructor can drag it
     somewhere better in a second. Eight candidates a ring and six
     rings is forty-eight overlap tests against a few dozen boxes --
     far too small to be worth being clever about.

     The step is the group's own footprint plus a whole name card,
     because `boxOf` measures the furniture and the cards hang off its
     edges. Stepping by the table alone drops the copy's chairs on top
     of the original's while the tables themselves miss each other. */
  const mine = new Set(shapes.map(s => s.id));
  const own = shapes.map(boxOf);
  const span = {
    x0: Math.min(...own.map(b => b.x0)), x1: Math.max(...own.map(b => b.x1)),
    y0: Math.min(...own.map(b => b.y0)), y1: Math.max(...own.map(b => b.y1)),
  };
  const round = v => Math.ceil(v / GRID) * GRID;   // lands on the grid
  const stepX = round(span.x1 - span.x0 + CARD_W + GRID);
  const stepY = round(span.y1 - span.y0 + CARD_H + GRID);

  const others = (section.shapes || [])
    .filter(s => !mine.has(s.id)).map(boxOf);
  const size = section.canvas || { width: 1000, height: 700 };
  const hits = (a, b) => a.x0 < b.x1 && b.x0 < a.x1
                      && a.y0 < b.y1 && b.y0 < a.y1;
  const clear = (dx, dy, bounded) => {
    const b = { x0: span.x0 + dx, x1: span.x1 + dx,
                y0: span.y0 + dy, y1: span.y1 + dy };
    if (bounded && (b.x0 < 0 || b.y0 < 0
                    || b.x1 > size.width || b.y1 > size.height)) return false;
    return !others.some(o => hits(b, o)) && !own.some(o => hits(b, o));
  };

  // Right first, then below, then the diagonal, then back the other
  // way: reading order, so the copy turns up where the eye looks.
  const ring = [[1, 0], [0, 1], [1, 1], [-1, 0], [0, -1],
                [-1, 1], [1, -1], [-1, -1]];
  /* Twice: once insisting on staying inside the declared canvas, once
     not. Dragging a desk is clamped to the canvas, so a copy should
     prefer to respect it -- but a full room would otherwise have
     nowhere to put a copy at all, and a desk slightly outside the
     declared bounds is something you can see and drag back. */
  for (const bounded of [true, false])
    for (let r = 1; r <= 6; r += 1)
      for (const [ux, uy] of ring)
        if (clear(ux * stepX * r, uy * stepY * r, bounded))
          return [ux * stepX * r, uy * stepY * r];
  // Nowhere at all. Offset it a little anyway: a copy you can see
  // sitting on its original beats a button that silently does nothing.
  return [GRID * 2, GRID * 2];
}

function duplicateGroup(section, group) {
  /* Another group laid out exactly like this one: the same furniture
     at the same size and angle, the same seats at the same offsets,
     the same version letters, the same label in the same corner.

     Empty of people, and that is not a shortcut. A student sits in one
     seat -- `room.check` refuses a room where anyone sits in two -- so
     there is nothing else a copy could do with them.

     The letters, on the other hand, come along deliberately. They are
     most of the reason to duplicate: a second table arranged like the
     first wants the same pattern of papers around it, not a fresh
     coloring that happens to be legal. */
  const shapes = shapesHolding(section, group);
  if (!shapes.length) return;

  const usedShapes = new Set(), usedSeats = new Set(), usedGroups = new Set();
  for (const sec of seatingRoom.sections || []) {
    for (const s of sec.shapes || []) {
      usedShapes.add(s.id);
      for (const seat of s.seats || []) usedSeats.add(seat.id);
    }
    for (const g of sec.groups || []) usedGroups.add(g.id);
  }

  const [dx, dy] = freeSpotFor(section, shapes);
  const renamed = new Map();            // old shape id -> the copy's id
  const seats = [];
  for (const shape of shapes) {
    const id = freshId("d", usedShapes);
    usedShapes.add(id);
    renamed.set(shape.id, id);
    const made = { id: id, kind: shape.kind,
                   at: [shape.at[0] + dx, shape.at[1] + dy], seats: [] };
    // Only if the original carries them: a desk that has never been
    // resized stores no size, and the copy should not invent one.
    if (shape.w) made.w = shape.w;
    if (shape.h) made.h = shape.h;
    if (shape.angle) made.angle = shape.angle;
    for (const seat of shape.seats || []) {
      /* This group's seats only. One desk can hold seats belonging to
         two groups, and duplicating one of them must not quietly take
         the other's chairs along. */
      if (!(group.seats || []).includes(seat.id)) continue;
      const sid = freshId(id + "-", usedSeats);
      usedSeats.add(sid);
      made.seats.push({ id: sid, at: seat.at.slice(),
                        student: "", version: seat.version || "" });
      seats.push(sid);
    }
    (section.shapes || (section.shapes = [])).push(made);
  }

  const fresh = {
    id: freshId("g", usedGroups),
    label: (group.label || "Table") + " (copy)",
    seats: seats,
    order: null,                 // its place in the print order is a choice
  };
  // The hue is copied only when the original chose one. A group with no
  // hue takes its color from its position in the list, and writing
  // that color down here would freeze a copy to a shade the original
  // would abandon the moment a group before it was deleted.
  if (typeof group.hue === "number") fresh.hue = group.hue;
  if (group.label_at && renamed.has(group.label_at.shape))
    fresh.label_at = { shape: renamed.get(group.label_at.shape),
                       anchor: group.label_at.anchor };
  (section.groups || (section.groups = [])).push(fresh);

  selected = { kind: "group", id: fresh.id };
  selectedChair = null;
  renderSeating();
}

/* The eight edges and corners you can pull, as fractions of the box.
   The same nine places the label can sit, less the middle -- one set
   of positions for both, so a desk has one vocabulary of points on it
   rather than two that nearly agree. */
const GRIPS = ["nw", "n", "ne", "w", "e", "sw", "s", "se"];
const SPAN = { nw: [-1, -1], n: [0, -1], ne: [1, -1], w: [-1, 0],
               e: [1, 0], sw: [-1, 1], s: [0, 1], se: [1, 1] };
const MIN_DESK = 60;

function paintShape(shape) {
  /* Move a desk and its people on screen without redrawing anything.

     A drag cannot re-render: the handle under the pointer is one of
     the elements a re-render replaces, and the replacement does not
     hold the pointer capture. The symptom was a grip that moved a
     millimetre and then went dead, because the first pointermove
     destroyed the thing receiving the rest of them. */
  const wrap = drawn.shapes[shape.id];
  if (!wrap) return;
  const [w, h] = shapeSize(shape);
  const ox = drawn.box ? drawn.box.x : 0, oy = drawn.box ? drawn.box.y : 0;
  wrap.style.left = (shape.at[0] - w / 2 - ox) + "px";
  wrap.style.top = (shape.at[1] - h / 2 - oy) + "px";
  wrap.style.width = w + "px";
  wrap.style.height = h + "px";
  wrap.style.transform = shape.angle ? `rotate(${shape.angle}deg)` : "";
  for (const seat of shape.seats || []) {
    const card = drawn.cards[seat.id];
    if (!card) continue;
    card.style.left = (shape.at[0] + seat.at[0] - CARD_W / 2 - ox) + "px";
    card.style.top = (shape.at[1] + seat.at[1] - CARD_H / 2 - oy) + "px";
  }
}

//: How far the selection ring runs outside the desk. Matches
//: `--pick-out` in the stylesheet; both have to move together.
const PICK_OUT = 12;

function addHandles(wrap, section, shape) {
  for (const key of GRIPS) {
    const [fx, fy] = SPAN[key];
    const grip = el("div", "grip grip-" + key);
    /* On the rectangle's *line*, which at a corner is not its corner.

       Placing them all at the full offset put the four edge handles
       exactly on the line and the four corner handles out in space
       past the rounded corner, which is the uneven spacing that
       looked like a mistake. A rounded corner of radius R bulges in
       by `R - R/sqrt(2)` from the corner point, so the corner
       handles come back by exactly that much and every handle meets
       the line the same way. */
    const R = 14 + PICK_OUT;
    const pull = R - R / Math.SQRT2;
    const out = (f, other) =>
      f === 0 ? 0 : f * (PICK_OUT - (other === 0 ? 0 : pull));
    grip.style.left = `calc(${50 + fx * 50}% + ${out(fx, fy)}px)`;
    grip.style.top = `calc(${50 + fy * 50}% + ${out(fy, fx)}px)`;
    grip.onpointerdown = e => resizeShape(e, section, shape, key);
    wrap.appendChild(grip);
  }
  const spin_ = el("div", "spinner");
  spin_.title = "Turn the desk. Hold shift for 15° steps";
  spin_.onpointerdown = e => rotateShape(e, section, shape);
  wrap.appendChild(spin_);
}

function resizeShape(event, section, shape, key) {
  /* Pull an edge or a corner. The chairs keep their places *relative*
     to the desk -- their offsets are scaled by the same factor -- so
     widening a table of four spreads the four out rather than leaving
     them huddled at the old spacing.

     The pointer's travel is un-rotated before it is used, so dragging
     the right edge of a desk turned forty degrees still widens it
     along its own length rather than along the screen's. */
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const scale = canvasScale();
  const start = [event.clientX, event.clientY];
  const [fx, fy] = SPAN[key];
  const [w0, h0] = shapeSize(shape);
  const at0 = shape.at.slice();
  const seats0 = (shape.seats || []).map(s => s.at.slice());
  const node = event.currentTarget;

  const place = e => {
    const [dx, dy] = spin((e.clientX - start[0]) / scale,
                          (e.clientY - start[1]) / scale,
                          -(shape.angle || 0));
    const w = Math.max(MIN_DESK, Math.round(w0 + fx * dx));
    const h = Math.max(MIN_DESK, Math.round(h0 + fy * dy));
    // The far edge stays put, so the desk grows from the side you
    // pulled rather than from its middle.
    const shift = spin(fx * (w - w0) / 2, fy * (h - h0) / 2,
                       shape.angle || 0);
    shape.w = w;
    shape.h = h;
    shape.at = [Math.round(at0[0] + shift[0]), Math.round(at0[1] + shift[1])];
    const kx = w / w0, ky = h / h0;
    (shape.seats || []).forEach((seat, i) => {
      seat.at = [Math.round(seats0[i][0] * kx), Math.round(seats0[i][1] * ky)];
    });
    paintShape(shape);
  };

  const finish = commit => {
    node.onpointermove = node.onpointerup = node.onpointercancel = null;
    if (!commit) {
      shape.w = w0; shape.h = h0; shape.at = at0;
      (shape.seats || []).forEach((s, i) => { s.at = seats0[i]; });
    }
    renderSeating();
  };
  node.setPointerCapture(event.pointerId);
  node.onpointermove = place;
  node.onpointerup = () => finish(true);
  node.onpointercancel = () => finish(false);
}

function groupMiddle(section, group, fallback) {
  /* The middle of everything the group is drawn on.

     A merged group turns about this rather than about each desk's
     own centre, which is the difference between a table arrangement
     swinging round as a unit and three tables each spinning on the
     spot in formation. */
  const all = shapesOfGroup(section, group);
  if (all.length < 2) return fallback.at.slice();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of all) {
    const [w, h] = shapeSize(s);
    x0 = Math.min(x0, s.at[0] - w / 2);
    y0 = Math.min(y0, s.at[1] - h / 2);
    x1 = Math.max(x1, s.at[0] + w / 2);
    y1 = Math.max(y1, s.at[1] + h / 2);
  }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

function rotateShape(event, section, shape) {
  /* Turn the desk about its own centre. The chairs turn with it --
     `turnShape` rewrites their offsets -- but the name cards do not:
     a card is read by a person standing up, not by the desk. */
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const node = event.currentTarget;
  /* Everything the group is drawn on, and where each piece started.

     A merged group swings about the middle of the whole arrangement:
     each desk turns on its own axis *and* rides round the common
     centre, which is the difference between a cluster of tables
     rotating as one and three tables spinning on the spot in
     formation. A group on one desk is the same code with a party of
     one and a pivot at its own centre. */
  const owner = groupFor(section, shape);
  const body = shapesOfGroup(section, owner);
  const party = body.length > 1 ? body : [shape];
  const pivot = groupMiddle(section, owner, shape);
  const start = party.map(s => ({
    shape: s, at: s.at.slice(), angle: s.angle || 0,
    seats: (s.seats || []).map(x => x.at.slice()),
  }));

  const was = shape.angle || 0;
  const seats0 = (shape.seats || []).map(s => s.at.slice());
  const box = seatingCanvas().getBoundingClientRect();
  const k = canvasScale();
  const ox = drawn.box ? drawn.box.x : 0, oy = drawn.box ? drawn.box.y : 0;
  const centre = [box.left + (pivot[0] - ox) * k,
                  box.top + (pivot[1] - oy) * k];
  const angleTo = e => Math.atan2(e.clientY - centre[1],
                                  e.clientX - centre[0]) * 180 / Math.PI;
  const from = angleTo(event);

  const place = e => {
    let to = was + (angleTo(e) - from);
    if (e.shiftKey) to = Math.round(to / 15) * 15;
    const by = Math.round(to) - was;
    // From the original offsets every time, so dragging back and
    // forth does not grind them down by rounding at each step.
    const r = by * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
    for (const first of start) {
      const s = first.shape;
      s.angle = first.angle;
      (s.seats || []).forEach((x, i) => { x.at = first.seats[i].slice(); });
      // Ride round the pivot, then turn on the spot. One desk has a
      // pivot at its own centre, so the first step moves it nowhere.
      const dx = first.at[0] - pivot[0], dy = first.at[1] - pivot[1];
      s.at = [pivot[0] + dx * cos - dy * sin,
              pivot[1] + dx * sin + dy * cos];
      turnShape(s, by);
      paintShape(s);
    }
  };

  const finish = commit => {
    node.onpointermove = node.onpointerup = node.onpointercancel = null;
    if (!commit) {
      for (const first of start) {
        first.shape.at = first.at;
        first.shape.angle = first.angle;
        (first.shape.seats || []).forEach((x, i) => { x.at = first.seats[i]; });
      }
      (shape.seats || []).forEach((s, i) => { s.at = seats0[i]; });
      shape.angle = was;
    }
    renderSeating();
  };
  node.setPointerCapture(event.pointerId);
  node.onpointermove = place;
  node.onpointerup = () => finish(true);
  node.onpointercancel = () => finish(false);
}

function removeShape(section, shape) {
  /* Standing people up rather than refusing. A desk you cannot delete
     because somebody is at it makes you go and move four people
     first, and they all end up back on the rail anyway. */
  const sitting = (shape.seats || []).filter(s => s.student).length;
  section.shapes = (section.shapes || []).filter(s => s !== shape);
  const gone = new Set((shape.seats || []).map(s => s.id));
  for (const group of groupsOf(section))
    group.seats = (group.seats || []).filter(id => !gone.has(id));
  // A group with nothing left in it is not a group.
  section.groups = groupsOf(section).filter(g => (g.seats || []).length);
  selected = null;
  renderSeating();
  if (sitting) toast(sitting + (sitting === 1 ? " person is" : " people are")
                     + " back on the unseated list.");
}

function addChair(section, shape) {
  const used = new Set();
  for (const sec of seatingRoom.sections || [])
    for (const s of sec.shapes || [])
      for (const seat of s.seats || []) used.add(seat.id);
  const spec = seatingState.shapes[shape.kind];
  // Below the lowest chair it already has, which is somewhere a person
  // could sit and never on top of another card.
  const low = (shape.seats || []).reduce((m, s) => Math.max(m, s.at[1]),
                                         -(spec ? spec.h / 2 : 40));
  shape.seats.push({ id: freshId(shape.id + "-", used),
                     at: [0, Math.round(low + CARD_H + 10)],
                     student: "", version: "" });
  renderSeating();
}

function removeChair(section, shape, seat) {
  shape.seats = (shape.seats || []).filter(s => s !== seat);
  for (const group of groupsOf(section))
    group.seats = (group.seats || []).filter(id => id !== seat.id);
  section.groups = groupsOf(section).filter(g => (g.seats || []).length);
  if (selectedChair === seat.id) selectedChair = null;
  renderSeating();
}

function boxOf(shape) {
  /* A desk's extent in room units, as an upright rectangle. A turned
     desk gets its bounding box rather than its true corners: the
     overlap test below only has to pick a winner, and a rotated
     polygon intersection would be a lot of arithmetic to decide the
     same thing in almost every real room. */
  const [w, h] = shapeSize(shape);
  const r = (shape.angle || 0) * Math.PI / 180;
  const bw = Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r));
  const bh = Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r));
  return { x0: shape.at[0] - bw / 2, x1: shape.at[0] + bw / 2,
           y0: shape.at[1] - bh / 2, y1: shape.at[1] + bh / 2 };
}

function newParentFor(section, shape, cx, cy) {
  /* Which desk a dropped seat now belongs to: whichever covers most
     of the seat's card.

     Ties and near-ties keep the seat where it is. A seat straddling
     two desks equally has no right answer, and moving it on a
     coin-toss is worse than leaving it -- the instructor can drag it
     a little further and be explicit. */
  const card = { x0: cx - CARD_W / 2, x1: cx + CARD_W / 2,
                 y0: cy - CARD_H / 2, y1: cy + CARD_H / 2 };
  const area = other => {
    const b = boxOf(other);
    const w = Math.min(card.x1, b.x1) - Math.max(card.x0, b.x0);
    const h = Math.min(card.y1, b.y1) - Math.max(card.y0, b.y0);
    return w > 0 && h > 0 ? w * h : 0;
  };
  const scored = (section.shapes || [])
    .map(s => ({ shape: s, area: area(s) }))
    .filter(s => s.area > 0)
    .sort((a, b) => b.area - a.area);
  if (!scored.length) return null;
  if (scored[0].shape === shape) return null;          // it stayed home
  // A clear winner, or nothing happens. Within a twentieth is a tie.
  const second = scored[1] ? scored[1].area : 0;
  if (scored[0].area - second < scored[0].area * 0.05) return null;
  return scored[0].shape;
}

function reparentSeat(section, from, to, seat, cx, cy) {
  /* Move the seat between desks, keeping it exactly where it was
     dropped: its offset is recomputed against its new desk's centre.
     Offsets are stored already-turned, so there is no angle to undo. */
  from.seats = (from.seats || []).filter(s => s !== seat);
  seat.at = [Math.round(cx - to.at[0]), Math.round(cy - to.at[1])];
  to.seats.push(seat);

  // And it joins the new desk's group, because a group is a set of
  // seats and the seat has moved to a different set of furniture.
  const mine = new Set((to.seats || []).map(s => s.id));
  const host = groupsOf(section).find(
    g => (g.seats || []).some(id => mine.has(id) && id !== seat.id));
  for (const g of groupsOf(section))
    g.seats = (g.seats || []).filter(id => id !== seat.id);
  if (host) host.seats.push(seat.id);
  section.groups = groupsOf(section).filter(g => (g.seats || []).length);
  return host;
}

//: How near a seat has to come to another seat's line before it
//: lands on it, in room units. Below about half the grid the snap is
//: never reachable, because the grid lands first.
const ALIGN_REACH = 11;

function alignSeat(moving, wx, wy) {
  /* The x of the nearest seat above or below, and the y of the
     nearest seat left or right -- the alignment every drawing
     program offers, which is worth more here than the grid is: a row
     of desks lines up on each other, not on an abstract lattice.

     Per axis and independent, so a seat can take its neighbour's
     column while keeping its own row. Returns null for an axis with
     nothing near, and the caller falls back to the grid there.

     Only seats. Shapes are not included because a desk at an angle
     has no honest edge to line up with -- its box is the unrotated
     one -- and a guide that pointed at the wrong edge would be worse
     than no guide. */
  let bx = null, by = null;
  let dx = ALIGN_REACH + 1, dy = ALIGN_REACH + 1;
  for (const other of drawn.seats) {
    if (other.id === moving) continue;
    const ax = Math.abs(other.x - wx);
    if (ax < dx) { dx = ax; bx = other.x; }
    const ay = Math.abs(other.y - wy);
    if (ay < dy) { dy = ay; by = other.y; }
  }
  return [dx <= ALIGN_REACH ? bx : null, dy <= ALIGN_REACH ? by : null];
}

function alignShape(moving, cx, cy) {
  /* Centre to centre, and only centre to centre.

     Edges were the other option and are not worth it: a desk can be
     turned, and its box is the unrotated one, so an edge guide would
     point at an edge the desk no longer has. A centre is a centre at
     every angle, and lining a row of tables up on their middles is
     the thing anybody is actually doing. */
  let bx = null, by = null;
  let dx = ALIGN_REACH + 1, dy = ALIGN_REACH + 1;
  for (const other of (currentSection().shapes || [])) {
    if (other.id === moving) continue;
    const ax = Math.abs(other.at[0] - cx);
    if (ax < dx) { dx = ax; bx = other.at[0]; }
    const ay = Math.abs(other.at[1] - cy);
    if (ay < dy) { dy = ay; by = other.at[1]; }
  }
  return [dx <= ALIGN_REACH ? bx : null, dy <= ALIGN_REACH ? by : null];
}

function showGuides(x, y) {
  /* The line it snapped to, so the snap is something you saw happen
     rather than something that happened to you. */
  let layer = document.getElementById("seat-guides");
  if (!layer) {
    layer = el("div");
    layer.id = "seat-guides";
    seatingCanvas().appendChild(layer);
  }
  layer.textContent = "";
  const ox = drawn.box ? drawn.box.x : 0, oy = drawn.box ? drawn.box.y : 0;
  if (x !== null) {
    const v = el("div", "guide v");
    v.style.left = (x - ox) + "px";
    layer.appendChild(v);
  }
  if (y !== null) {
    const h = el("div", "guide h");
    h.style.top = (y - oy) + "px";
    layer.appendChild(h);
  }
}

function hideGuides() {
  const layer = document.getElementById("seat-guides");
  if (layer) layer.remove();
}

function nudgeSeat(event, section, shape, seat) {
  // The same two steps the furniture takes, for the same reason: a
  // pointer is bad at the last few units.
  const step = event.shiftKey ? 1 : GRID;
  const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0],
               ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
  if (!by) return;
  event.preventDefault();
  seat.at = [seat.at[0] + by[0], seat.at[1] + by[1]];
  renderSeating();
  const again = drawn.cards[seat.id];
  if (again) again.focus();
}

function dragChair(event, card, section, shape, seat) {
  /* Where a seat sits on its group. The anchor is an offset from the
     shape's centre, so this writes `seat.at` and the desk can still be
     moved afterwards without the seats coming loose.

     Snapped to the same grid as the furniture: an earlier version left
     seats free on the grounds that a real chair does not line up with
     anything, which was true and unhelpful -- what lines up is the
     drawing, and a chart of seats at arbitrary half-pixels looks
     like a mistake.

     Dropped over a different desk, the seat changes hands. Only here:
     shoving two desks together in Groups mode must not quietly
     rearrange who belongs to whom. */
  if (event.pointerType === "mouse" && event.button !== 0) return;
  // Held space means "move the view", whatever the pointer is over.
  // Letting this run would move the thing instead of the room.
  if (spaceDown) return;
  if (addToBand(event, seat.id)) return;
  event.preventDefault();
  // Touching a chair chooses its desk too, so the strip's add and
  // remove are about the thing just touched rather than about
  // whatever was chosen before.
  selectedChair = seat.id;
  selected = { kind: "shape", id: shape.id };
  const scale = canvasScale();
  const start = [event.clientX, event.clientY];
  const home = seat.at.slice();
  const spec = seatingState.shapes[shape.kind];
  const ox = drawn.box ? drawn.box.x : 0, oy = drawn.box ? drawn.box.y : 0;
  let moved = false;

  const place = e => {
    if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 3) return;
    moved = true;
    /* Snapped in *room* coordinates, not relative ones, so a seat
       lands on the same grid the desks do however far its own desk
       happens to sit off it. */
    const snap = v => Math.round(v / GRID) * GRID;
    const rawx = shape.at[0] + home[0] + (e.clientX - start[0]) / scale;
    const rawy = shape.at[1] + home[1] + (e.clientY - start[1]) / scale;
    /* A neighbour's line first, the grid second. Alignment wins
       because it is the thing that was aimed at: the grid is always
       within half a cell, so checking it first would mean the snap
       to a neighbour never fired. */
    const [ax, ay] = alignSeat(seat.id, rawx, rawy);
    const wx = ax !== null ? ax : snap(rawx);
    const wy = ay !== null ? ay : snap(rawy);
    showGuides(ax, ay);
    seat.at = [wx - shape.at[0], wy - shape.at[1]];
    card.style.left = (wx - CARD_W / 2 - ox) + "px";
    card.style.top = (wy - CARD_H / 2 - oy) + "px";

    // Say which desk would take it, before it is let go.
    const host = newParentFor(section, shape, wx, wy);
    for (const w of Object.values(drawn.shapes)) w.classList.remove("adopting");
    if (host && drawn.shapes[host.id])
      drawn.shapes[host.id].classList.add("adopting");
  };

  const finish = commit => {
    card.onpointermove = card.onpointerup = card.onpointercancel = null;
    for (const w of Object.values(drawn.shapes)) w.classList.remove("adopting");
    hideGuides();          // the lines belong to the drag, not the room
    if (!commit) seat.at = home;
    if (!moved || !commit) { renderSeating(); return; }

    const wx = shape.at[0] + seat.at[0], wy = shape.at[1] + seat.at[1];
    const host = newParentFor(section, shape, wx, wy);
    if (host) {
      const g = reparentSeat(section, shape, host, seat, wx, wy);
      selected = { kind: "shape", id: host.id };
      toast(g && g.label ? "Moved to " + g.label : "Moved to another group");
    }
    renderSeating();
  };

  card.setPointerCapture(event.pointerId);
  card.onpointermove = place;
  card.onpointerup = () => finish(true);
  card.onpointercancel = () => finish(false);
}


// --------------------------------------------------------- up next --

function upnextWalk() {
  const key = seatingSection + "|" + upnextKind;
  let walk = upnextWalks.get(key);
  if (!walk) {
    /* Starts *at* the first one, not before it. "Ready" was a state
       whose only content was that nothing had happened yet, and the
       only thing anybody ever did from it was press next to leave. */
    walk = { line: null, at: 0, of: "" };
    upnextWalks.set(key, walk);
  }
  return walk;
}

function upnextOrder(section) {
  /* The line, built once per walk and kept until the room changes
     under it.

     Kept, because stepping backwards has to show the person you just
     saw. A fresh shuffle on every render would make the back arrow a
     second forward arrow with extra steps. */
  const walk = upnextWalk();
  const of = drawn.seats.length + "/" + groupsOf(section).length;
  if (walk.line && of === walk.of) return walk.line;
  walk.of = of;
  walk.line = buildUpnext(section);
  // A seat appeared or went away, so the line is new. Keep the place
  // rather than starting over; only a line that got shorter than the
  // place forces one.
  if (walk.at >= walk.line.length) walk.at = 0;
  return walk.line;
}

function shuffled(list) {
  /* Fisher-Yates. `sort(() => Math.random() - 0.5)` is not a shuffle:
     it is a comparison function that lies, and it leaves the first few
     in place more often than chance does. In a classroom that is the
     difference between being fair and looking fair. */
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function buildUpnext(section) {
  const names = (seatingState && seatingState.names) || {};
  const seated = drawn.seats.filter(s => s.seat.student);

  if (upnextKind === "person")
    return shuffled(seated.map(s => ({
      label: (names[s.seat.student] || {}).full || "\u2014",
      seats: [s.id],
    })));

  /* Shuffled, like the people. Print order was the first draft's
     answer -- an order the room already had an opinion about -- but an
     order anybody can predict is an order the back row has worked out
     by the third table, and then being called on stops being a reason
     to pay attention. Every walk is shuffled for the same reason. */
  if (upnextKind === "group")
    return shuffled(printOrder(section)
      .map(g => ({ label: g.label || "(no label)", group: g,
                   seats: (g.seats || []).filter(id => drawn.cards[id]) }))
      .filter(e => e.seats.length));

  /* One from each group, by version letter.

     Each group's seats are put in the room's own version order, and
     step i takes the seat at `i % however many it has`. So with
     letters A-E and a group of three, step D lands on the same seat as
     step A -- which is the instructor's rule, and is also the only
     answer that gives every seat in a small group the same number of
     turns.

     The number of steps is the longer of the two: usually the version
     list, but a group with more seats than there are letters would
     otherwise have seats that never come up at all.

     The steps are shuffled, not the seats inside them. Each step is
     still "everybody's C", because that is the thing being shown --
     what moves is which letter comes up when. */
  /* Seat letters, not print versions. "All the Cs" means the third
     chair at every table, which is a thing you can point at from the
     front of the room; the third *paper* is not, and after the
     versions have been reshuffled for printing the two have nothing
     to do with each other. */
  const rank = id => {
    const at = ALPHABET.indexOf(drawn.slots[id] || "");
    return at < 0 ? ALPHABET.length : at;
  };
  const groups = printOrder(section).map(g => (g.seats || [])
    .map(id => drawn.seats.find(s => s.id === id))
    .filter(s => s && s.seat.student)
    .sort((a, b) => rank(a.id) - rank(b.id)))
    .filter(seats => seats.length);
  const widest = groups.reduce((n, g) => Math.max(n, g.length), 0);
  const letters = ALPHABET.slice(0, widest).split("");
  const steps = widest;
  const line = [];
  for (let i = 0; i < steps; i += 1)
    line.push({
      label: letters.length ? letters[i % letters.length] : String(i + 1),
      seats: groups.map(g => g[i % g.length].id),
    });
  return shuffled(line);
}

function upnextStep(by) {
  const section = currentSection();
  if (!section) return;
  const line = upnextOrder(section);
  if (!line.length) { toast("Nobody is seated in this room yet."); return; }
  const walk = upnextWalk();
  walk.at = (walk.at + by + line.length) % line.length;
  renderSeating();
}



function drawUpNext(strip, section) {
  /* Who is up: a back arrow, the name, how far through, a forward
     arrow -- and on the left the one control that says what "who"
     means here.

     The kind cycles on a click rather than opening a menu. There are
     three of them, the glyph says which one you are on, and a menu
     over a strip that is itself over a projected room is two layers of
     chrome to answer a question with three answers. */
  strip.hidden = false;
  strip.classList.add("upnextstrip");

  const spec = UPNEXT_KINDS.find(k => k.value === upnextKind)
    || UPNEXT_KINDS[0];
  const next = UPNEXT_KINDS[(UPNEXT_KINDS.indexOf(spec) + 1)
                            % UPNEXT_KINDS.length];
  const kind = el("button", "ibtn tiny kindbtn");
  kind.type = "button";
  kind.title = spec.why + "  (click for: " + next.label.toLowerCase() + ")";
  kind.appendChild(svgIcon(ICON[spec.icon]));
  kind.onclick = () => {
    upnextKind = next.value;       // a different walk, with its own place
    renderSeating();
  };
  strip.appendChild(kind);
  strip.appendChild(el("span", "isep"));

  const line = upnextOrder(section);
  const arrow = (dir, why) => {
    const b = el("button", "ibtn tiny steparrow");
    b.type = "button";
    b.title = why;
    b.appendChild(svgIcon(dir < 0 ? ICON.back : ICON.fwd));
    b.disabled = !line.length;
    b.onclick = () => upnextStep(dir);
    return b;
  };
  strip.appendChild(arrow(-1, "The one before"));

  const at = upnextWalk().at;
  const here = at < line.length ? line[at] : null;
  strip.appendChild(el("span", "sname upname",
    here ? here.label : "Nobody is seated here"));
  if (line.length)
    strip.appendChild(el("span", "smeta upcount",
                         (at + 1) + "/" + line.length));

  strip.appendChild(arrow(1, "The next one"));
}

function drawHues(section) {
  /* The group's colors, in the drawer that belongs to the dot.

     Whose colors it shows is read off the dot itself rather than
     worked out again here: the dot is built by `drawStrip`, which is
     the one place that decides what the strip is describing, and a
     second copy of that decision is a second thing to keep right. No
     dot means no group is selected, so there is nothing to open.
  */
  const pop = document.getElementById("seat-hues");
  if (!pop) return;
  const dot = document.getElementById("seat-swatch");
  const group = dot
    ? groupsOf(section).find(g => g.id === dot.dataset.group) : null;
  pop.hidden = !group;
  if (!group) {
    huesOpen = false;
    huesFor = null;
    pop.textContent = "";
    return;
  }

  /* Rebuilt only for a different group. Otherwise the existing
     buttons are *told* which one is current, which is 12.13's rule
     and here it is load-bearing rather than cosmetic: the custom
     slot holds a live `input type="color"` whose preview calls
     `renderSeating` on every movement of the picker. Rebuilding in
     that render would replace the element the platform's picker is
     anchored to, and the picker would shut on first use. */
  if (huesFor !== group.id) {
    huesFor = group.id;
    pop.textContent = "";
    for (const hue of HUES) {
      const b = el("button", "hue");
      b.type = "button";
      b.dataset.hue = hue;
      b.style.setProperty("--h", hue);
      b.style.setProperty("--c", 1);
      b.onclick = () => {
        group.hue = hue;
        delete group.chroma;        // back to the standard strength
        huesOpen = false;           // picking one is also closing it
        renderSeating();
      };
      pop.appendChild(b);
    }

    /* One more slot: anything else.

       `input type="color"` rather than a wheel built here. It is the
       platform's own picker, which means it already has a visual
       field, a hex box, RGB numbers and -- on every desktop -- an
       eyedropper, all of it in the conventions of whatever machine
       the instructor is sitting at, none of it to maintain. Writing a
       worse one would be the whole point of the exercise lost.

       What comes back is a full color and what is kept is its hue and
       its vividness; `oklchOf` says why. */
    const own = el("button", "hue custom");
    own.type = "button";
    own.title = "Any other color";
    const pick = el("input");
    pick.type = "color";
    // `input` rather than `change`: the picker previews live on every
    // platform that has one, and watching the room follow is most of
    // how you tell whether a color works against the paper.
    pick.oninput = () => {
      const got = oklchOf(pick.value);
      group.hue = Math.round(got.hue * 10) / 10;
      group.chroma = got.chroma;
      renderSeating();
    };
    own.appendChild(pick);
    own.onclick = () => pick.click();
    pop.appendChild(own);
  }

  // Which one is current, every render, on whichever buttons are
  // already there.
  const standard = chromaOf(group) === 1;
  const mine = hueOf(section, group);
  for (const b of pop.querySelectorAll(".hue")) {
    const own = b.classList.contains("custom");
    b.classList.toggle("on", own ? !standard
                                 : standard && Number(b.dataset.hue) === mine);
    const pick = own ? b.querySelector("input") : null;
    // Not while the picker is open on it: writing `value` under a
    // live picker is what makes one jump back to the old color.
    if (pick && document.activeElement !== pick)
      pick.value = hexOf(mine || 255, chromaOf(group));
  }
}

function renameOnCanvas(tag, group) {
  /* Edit the pill in place, at its size and in its position, so the
     name is retyped where it lives rather than in a box elsewhere
     that happens to hold the same string.

     In the group's own color, not the accent. The accent means "the
     state you are in"; a yellow-green ring round a purple group's
     name said nothing about the purple group. */
  const section = currentSection();
  const hue = hueOf(section, group);
  const wrap = el("span", "renaming");
  wrap.style.cssText = tag.style.cssText;
  tint(wrap, hue, chromaOf(group));

  const input = el("input", "pillrename");
  input.type = "text";
  input.value = group.label || "";
  input.size = Math.max(8, (group.label || "").length + 2);
  wrap.appendChild(input);

  /* A cross, because clearing the box is not how anybody expects to
     delete a label -- emptying a field reads as "I have not typed it
     yet", not as "there should not be one". */
  const kill = el("button", "unlabel", "×");
  kill.type = "button";
  kill.title = "No label on this group";
  kill.onmousedown = e => e.preventDefault();   // keep focus off the blur
  kill.onclick = () => { done = true; group.label = ""; renderSeating(); };
  wrap.appendChild(kill);

  tag.replaceWith(wrap);
  input.focus();
  input.select();
  let done = false;
  const settle = keep => {
    if (done) return;
    done = true;
    if (keep) group.label = input.value.trim();
    renderSeating();
  };
  input.onblur = () => settle(true);
  input.onkeydown = e => {
    e.stopPropagation();          // Escape here is "stop editing"
    if (e.key === "Enter") { e.preventDefault(); settle(true); }
    if (e.key === "Escape") { e.preventDefault(); settle(false); }
  };
}

function renameGroup(span, group) {
  /* Edit in place. The label is already on screen in the strip and on
     the pill, so a dialog would be a third copy of it. */
  const input = el("input", "srename");
  input.type = "text";
  input.value = group.label || "";
  span.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const settle = keep => {
    if (done) return;
    done = true;
    if (keep) group.label = input.value.trim();
    renderSeating();
  };
  input.onblur = () => settle(true);
  input.onkeydown = e => {
    if (e.key === "Enter") { e.preventDefault(); settle(true); }
    // Escape has to stop here, or the view's own handler takes it as
    // "clear the selection" and the strip vanishes mid-edit.
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); settle(false); }
  };
}

function standingIn(section) {
  /* Everybody on this section's roster with no chair anywhere, in the
     order the rail lists them.

     Its own function because two things ask now -- the rail draws
     them and "Seat everyone" sends them -- and the filtering below is
     a judgement call rather than an obvious rule. Two copies of a
     judgement call drift the first time one of them is improved.
  */
  if (!section || !seatingState) return [];
  const sitting = new Set();
  for (const sec of (seatingRoom && seatingRoom.sections) || [])
    for (const shape of sec.shapes || [])
      for (const seat of shape.seats || [])
        if (seat.student) sitting.add(seat.student);

  // Filtered to this section when the roster uses that name; when it
  // does not, everybody is shown, because hiding people behind a name
  // mismatch is the worse of the two failures.
  const name = section.name || "";
  const known = Object.values(seatingState.sections).includes(name);
  return Object.keys(seatingState.names)
    .filter(k => !sitting.has(k)
                 && (!known || seatingState.sections[k] === name))
    .sort((a, b) => seatingState.names[a].full
                      .localeCompare(seatingState.names[b].full));
}

//: What every island leaves between itself and the next one. The
//: strip and the mode rail sit this far apart, so the unseated rail
//: uses it too rather than a second number that looks about right.
const ISLE_GAP = 8;

function placePen() {
  /* Where the unseated rail starts and stops, measured.

     Both ends were constants: 68 from the top and a reserve at the
     bottom. Which meant the top gap was 7 where every other gap in
     the window is 8, and the bottom landed 3px above the strip when
     the mode rail was furled -- the resting state, and the one it is
     compared against.

     **The bottom follows the strip only while the mode rail is
     furled.** Unfurling the rail lifts the strip by about 110px, and
     a persistent list that lost a third of its height every time a
     transient flyout opened -- scrolling whatever was in view out of
     it -- would be worse than the misalignment this fixes. So the
     resting state is the one that lines up, and an open flyout
     leaves the rail where it was.
  */
  const pen = seatingPen();
  if (!pen || pen.hidden) return;
  const app = document.getElementById("view-seating");
  if (!app) return;
  const base = app.getBoundingClientRect();
  const box = sel => {
    const node = document.querySelector(sel);
    if (!node || (!node.offsetWidth && !node.offsetHeight)) return null;
    return node.getBoundingClientRect();
  };

  /* Fractional, not rounded. The pane runs at a device pixel ratio
     of 1.5, so rounding each edge to a whole pixel first put both
     gaps one out -- 9 where every other gap is 8. */
  const above = box(".at-tr");
  const top = above ? (above.bottom - base.top) + ISLE_GAP : 68;

  /* The strip's bottom edge when it is there and the mode rail is
     down; otherwise clear of the corner button, which is the only
     other thing on this edge. */
  const corner = box("#seat-plus");
  const strip = box("#seat-strip");
  const rail = document.getElementById("seat-modes");
  const furled = !rail || !rail.classList.contains("open");
  let bottom = corner
    ? (corner.top - base.top) - ISLE_GAP
    : base.height - 64;
  if (strip && furled)
    bottom = Math.min(bottom, strip.bottom - base.top);

  pen.style.top = top.toFixed(2) + "px";
  pen.style.maxHeight = Math.max(80, bottom - top).toFixed(2) + "px";
}

function drawPen(section) {
  /* Everyone with no chair, as the students they are: the same card as
     a seated one, grey because it has no group. Being grey is the
     status -- it needs no caption, and an earlier "2 standing" said in
     words what the design should carry.

     Hidden when everybody is seated, because an empty rail is a box
     around nothing; it comes back mid-drag as a drop target. */
  const pen = seatingPen();
  pen.textContent = "";
  pen.classList.remove("over");
  if (seatingMode !== "people") { pen.hidden = true; return; }

  const standing = standingIn(section);
  pen.hidden = standing.length === 0;
  for (const key of standing) {
    const card = el("div", "seatcard movable");
    tint(card, null);
    fillCard(card, seatingState.names[key], "", PEN_CARD_W, PEN_NAME);
    if (picked && !picked.seat && picked.who === key)
      card.classList.add("picked");
    card.onpointerdown = e => dragName(e, card, { key: key });
    pen.appendChild(card);
  }
}

function drawStageBar(section, count) {
  const stage = document.getElementById("seat-stage");
  /* Only when the controls are away. It exists to say what the islands
     would have said; with them back it is a second answer to the same
     question, printed underneath the first. */
  const stage_wanted = projecting();
  stage.hidden = !stage_wanted;
  if (!stage_wanted) return;
  document.getElementById("stage-section").textContent = section.name || "";
  /* One instruction, and only the one you cannot guess. The count and
     the arrows are in the Up Next strip, which is on screen while they
     mean anything; the bar used to repeat them underneath, and reading
     a line of small grey text at the front of a room is work nobody
     does twice. */
  document.getElementById("stage-keys").textContent = "esc to leave";
}

// ---------------------------------------------------------------- drawer --

/* The hamburger unfolds the island it sits in rather than opening a
   menu over the room. What was in that menu was the furniture and two
   display toggles, which is a drawer with one useful thing in it and a
   lid on top; unfolded in place they are next to the room's identity,
   where they belong. */
function showOpen() {
  /* Put the three open-states on the elements, without redrawing.

     This is why the rail snapped open when hover became click: a
     press called `renderSeating`, which rebuilds the rail's rows, and
     a brand new element has no previous value to transition *from*,
     so it is simply born at its open height. Hovering worked only
     because hovering does not re-render.

     Opening something is not a change to the room. It changes which
     of two states an element is in, and the element is already there
     to be told. */
  const rail = document.getElementById("seat-modes");
  const pal = document.getElementById("seat-palette");
  const menu = document.getElementById("seat-savemenu");
  const hues = document.getElementById("seat-hues");
  const bgs = document.getElementById("seat-bgs");
  if (rail) rail.classList.toggle("open", railOpen);
  for (const [node, open] of [[pal, paletteOpen], [menu, saveOpen],
                              [hues, huesOpen], [bgs, bgOpen]]) {
    if (!node) continue;
    /* The exact height, not a guess.

       `max-height: 320px` on a drawer 140px tall means the curve runs
       out in the first third and the rest of the duration is the box
       sitting still -- which is the jitter: a fast move, then a
       stall, then the padding and the fade finishing on their own
       schedule. Measured, every property lands together. */
    /* Measured with the cap off.

       Two ratchets lived here. `scrollHeight` includes the padding
       when the drawer is open and not when it is shut, so a flat
       `+10` made an open measurement ten pixels too tall -- and the
       Printing menu re-measures on every press of the by-group
       switch, so it grew ten pixels a press. Adding the padding
       only when closed fixed that and left the other: `scrollHeight`
       is a whole number, so a drawer capped at its own rounded-down
       height measures one pixel shorter next time, and the menu
       shrank a pixel a press instead.

       Both go away by measuring what the contents actually want
       rather than what they have been allowed. The cap comes off,
       the height is read, the cap goes back on -- all before the
       frame is painted, so nothing flashes. */
    const capped = node.style.maxHeight;
    node.style.maxHeight = "none";
    const pad = node.classList.contains("open") ? 0 : 10;
    const full = node.scrollHeight + pad;
    node.style.maxHeight = capped;
    node.style.setProperty("--full", full + "px");
    node.classList.toggle("open", open);
  }
  const plus = document.getElementById("seat-plus");
  if (plus) {
    const drawered = seatingMode === "groups" || seatingMode === "printing"
    || seatingMode === "people";
    plus.classList.toggle("on", drawered && paletteOpen);
    plus.setAttribute("aria-expanded", String(drawered && paletteOpen));
  }

  /* The save menu is placed here rather than where it is built,
     because where it is built the floppy is still hidden.
     `#seat-saving` is unhidden further down the same render, so
     measuring the button a few lines earlier gave a rect of zeros
     and put the menu at the top left corner of the app. */
  if (menu && !menu.hidden) {
    const near = document.getElementById("seat-save");
    const app = document.getElementById("view-seating")
      .getBoundingClientRect();
    const box = near.getBoundingClientRect();
    menu.style.left = Math.round(box.left - app.left) + "px";
    menu.style.top = Math.round(box.bottom - app.top + 8) + "px";
  }

  /* The swatches sit above their dot, not below it, because the dot
     is at the bottom of the window and there is nothing under it.
     Anchored by `bottom`, so the drawer unrolls upward out of the dot
     the way the furniture does out of the plus. */
  /* Under the island it belongs to, at its right edge, which is where
     a menu opened from a toolbar button goes. */
  const bgBtn = document.getElementById("seat-bg");
  if (bgs && !bgs.hidden && bgBtn) {
    const app = document.getElementById("view-seating")
      .getBoundingClientRect();
    const box = bgBtn.getBoundingClientRect();
    bgs.style.left = Math.round(box.left - app.left - 40) + "px";
    bgs.style.top = Math.round(box.bottom - app.top + 8) + "px";
    bgBtn.classList.toggle("on", bgOpen);
    bgBtn.setAttribute("aria-expanded", String(bgOpen));
  }

  const dot = document.getElementById("seat-swatch");
  if (hues && !hues.hidden && dot) {
    const app = document.getElementById("view-seating")
      .getBoundingClientRect();
    const box = dot.getBoundingClientRect();
    hues.style.left = Math.round(box.left - app.left - 6) + "px";
    hues.style.bottom = Math.round(app.bottom - box.top + 8) + "px";
    dot.classList.toggle("on", huesOpen);
    dot.setAttribute("aria-expanded", String(huesOpen));
  }
}

function closeDrawers() {
  /* Put every drawer away, and say whether any of them was out.

     One function because there are four now and three places have to
     close all of them -- a press on bare paper, a pan that turned out
     to be a click, and Escape. Listing the flags at each site is
     exactly how the fourth one ends up forgotten at two of them. */
  const was = paletteOpen || railOpen || saveOpen || huesOpen || bgOpen;
  paletteOpen = railOpen = saveOpen = huesOpen = bgOpen = false;
  return was;
}

const BACKGROUNDS = [
  { value: "grey", label: "Grey", why: "The default: a very pale grey." },
  { value: "white", label: "White", why: "The most contrast, for a dim "
    + "projector or a bright room." },
  { value: "warm", label: "Warm", why: "A little cream, which settles a "
    + "projector that runs blue." },
  { value: "cool", label: "Cool", why: "A little blue, which settles a "
    + "projector that runs yellow." },
];

function backgroundOf(section) {
  return ((section && section.canvas) || {}).background || "grey";
}

function setBackground(section, value) {
  if (!section) return;
  section.canvas = section.canvas || {};
  // Absent is the default, so choosing grey removes the key rather
  // than writing it: a room nobody has re-tinted stores nothing.
  if (value === "grey") delete section.canvas.background;
  else section.canvas.background = value;
  bgOpen = false;
  renderSeating();
}

function drawBackgrounds(section) {
  const pop = document.getElementById("seat-bgs");
  if (!pop) return;
  pop.hidden = !section || projecting();
  if (pop.hidden) { bgOpen = false; return; }
  const now = backgroundOf(section);
  if (!pop.childElementCount)
    for (const opt of BACKGROUNDS) {
      const b = el("button", "bgsw", opt.label);
      b.type = "button";
      b.dataset.bg = opt.value;
      b.title = opt.why;
      // Each swatch is painted in the background it offers, by
      // wearing the same attribute the canvas does. One definition
      // of what "warm" means, not two.
      b.setAttribute("data-bg-sample", opt.value);
      b.onclick = () => setBackground(currentSection(), opt.value);
      pop.appendChild(b);
    }
  for (const b of pop.querySelectorAll(".bgsw"))
    b.classList.toggle("on", b.dataset.bg === now);
}

function toggleBackgrounds() {
  const same = bgOpen;
  closeDrawers();
  bgOpen = !same;
  showOpen();
}

function toggleHues(section, group) {
  /* The dot again is "put it away", which is what every other one of
     these does and what the old swatches could not: created fresh on
     each press, a second press built a second copy on top of the
     first. */
  const same = huesOpen && huesFor === group.id;
  if (!same) paletteOpen = saveOpen = false;      // one open at a time
  huesOpen = !same;
  showOpen();
}

/* A drawer may only scroll once it has stopped growing. Listening
   once, at startup, rather than per open: a `transitionend` on a
   drawer that is closing has to take the class off again. */
function watchPalette() {
  const pal = document.getElementById("seat-palette");
  if (!pal) return;
  pal.addEventListener("transitionend", e => {
    if (e.propertyName !== "max-height") return;
    pal.classList.toggle("settled", pal.classList.contains("open"));
  });
}

function togglePalette(force) {
  paletteOpen = force !== undefined ? force : !paletteOpen;
  if (!paletteOpen)
    document.getElementById("seat-palette")?.classList.remove("settled");
  if (paletteOpen) saveOpen = huesOpen = false;   // one open at a time
  showOpen();
}

function printActions(section) {
  /* What Printing can do to the room, as opposed to what you can do
     to one seat.

     In the corner button rather than a menu. A right-click menu hides
     its contents, cannot be reached from a keyboard without knowing
     it is there, and has no honest answer on a touch screen -- the
     usual one is a long press, which in this canvas is already the
     start of a drag. A button that unrolls a labelled list is visible,
     is one ordinary tap, is focusable, and behaves the same under a
     finger. It is also the mechanism this window already has, built
     for the furniture. */
  /* First, because it decides what the rest of the list means: the
     two numbering actions below say "groups" or "seats" according to
     it. It had been in the top-left island with the room's name,
     which was the right category -- a property of the document --
     and the wrong size: the island was already running under its
     neighbour and this was 139px of it. In the drawer it is beside
     the actions it governs, labelled, and costs no edge. */
  const now = PRINT_BYS.find(o => o.value === printBy()) || PRINT_BYS[0];
  const next = PRINT_BYS[(PRINT_BYS.indexOf(now) + 1) % PRINT_BYS.length];
  /* The label *is* the value, the way the display switch's label is
     ("Seat letters" outside Printing, "Version labels" inside it).
     It had been "Ordering" in grey with "by seat" in white beside it
     and a swap glyph at each end -- two text colors and the same
     arrows twice to say one thing. */
  const ordering = {
    icon: "swapby", label: now.label, setting: true,
    why: now.why + "  (click for: " + next.label.toLowerCase() + ")",
    go: () => { setPrintBy(next.value); paletteOpen = true; renderSeating(); },
  };
  const spread = {
    icon: "vletters", label: "Shuffle versions",
    why: "Hand the letters out again, as far apart as the room allows: "
      + "nobody beside or across from somebody with the same paper.",
    go: () => spreadVersions(section),
  };
  const count = {
    icon: "howmany", label: "Set version count…",
    why: "How many different papers are in play.",
    go: () => askVersionCount(section),
  };
  const byClick = {
    icon: "pointer",
    label: "Click in order",
    why: printBy() === "group"
      ? "Click the groups in the order you want them printed."
      : "Click the seats in the order you want them printed.",
    go: () => startNumbering(),
  };
  const byPath = {
    icon: "path",
    label: "Draw the route",
    why: "Trace the route you will walk. Whatever the line passes "
      + "takes the next place. Lift the pointer to skip a gap and "
      + "carry on; press Done when the route is finished.",
    go: () => startWalking(),
  };
  return [ordering, byClick, byPath, spread, count];
}

function startNumbering() {
  numbering = { taken: [] };
  paletteOpen = false;
  selected = null;
  selectedChair = null;
  renderSeating();
}

function startWalking() {
  numbering = { taken: [] };
  walking = { on: false, strokes: [] };
  paletteOpen = false;
  selected = null;
  selectedChair = null;
  renderSeating();
}

function walkPast(cx, cy) {
  /* Whatever the line is passing takes the next place.

     Within half a card of a seat's middle, which is generous on
     purpose: this is a route sketched with a hand, not a series of
     aimed clicks, and asking somebody to pass exactly through a
     centre would make a drawn path worse than clicking.

     Only forward. Crossing your own line does not un-count anything
     -- a walk doubles back all the time and an instructor who wants
     to undo one has the click for it. */
  const section = currentSection();
  if (!section || !numbering) return;
  let best = null, gap = CARD_W * 0.5;
  for (const seat of drawn.seats) {
    const d = Math.hypot(seat.x - cx, seat.y - cy);
    if (d < gap) { gap = d; best = seat; }
  }
  if (!best) return;
  const id = printBy() === "group"
    ? (groupOfSeat(section)[best.id] || {}).id : best.id;
  if (!id || numbering.taken.includes(id)) return;
  numbering.taken.push(id);
  paintWalk();
  renderSeating();
}

function smoothPath(points) {
  /* A rounded line through the samples rather than a polyline of
     every pointer event.

     Each segment is a quadratic curve whose control point is the
     sample and whose ends are the midpoints between samples -- the
     standard freehand smoothing, one pass, no fitting. A path drawn
     pixel by pixel is a jagged thing with a visible corner at every
     event, and at a canvas scale those corners are what makes a
     drawn line look like a mistake rather than a gesture. */
  if (points.length < 2) return "";
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [mx, my] = mid(points[i], points[i + 1]);
    d += ` Q ${points[i][0]} ${points[i][1]} ${mx} ${my}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last[0]} ${last[1]}`;
  return d;
}

function paintWalk() {
  /* The line itself, in its own SVG over the canvas. In room units,
     so it is drawn once and the zoom scales it like everything else
     rather than it needing redrawing at every scale. */
  const svg = document.getElementById("seat-walk");
  if (!svg) return;
  svg.textContent = "";
  const area = drawn.box;
  /* `.on`, not `.hidden`.

     `hidden` is a property of `HTMLElement`, and an `<svg>` is an
     `SVGElement`: assigning `svg.hidden = false` sets a plain
     JavaScript property that nothing reads and leaves the `hidden`
     attribute from the markup exactly where it was. The route was
     drawn correctly, in the right place, at the right size, inside an
     element the browser was still refusing to display. */
  if (!walking || !area) { svg.classList.remove("on"); return; }
  svg.classList.add("on");
  svg.setAttribute("viewBox", `0 0 ${area.w} ${area.h}`);
  svg.setAttribute("width", area.w);
  svg.setAttribute("height", area.h);
  const NS = "http://www.w3.org/2000/svg";
  for (const stroke of walking.strokes) {
    const d = smoothPath(stroke);
    if (!d) continue;
    const line = document.createElementNS(NS, "path");
    line.setAttribute("d", d);
    line.setAttribute("class", "walkline");
    svg.appendChild(line);
  }
}

function walkPointer(event) {
  if (!walking || seatingMode !== "printing") return false;
  /* An open drawer is dismissed by the press, not drawn through. A
     menu is in front of the canvas and has to behave as though it is:
     the first press outside it puts it away, and that press does
     nothing else. */
  if (paletteOpen) { paletteOpen = false; renderSeating(); return true; }
  if (event.pointerType === "mouse" && event.button !== 0) return true;
  event.preventDefault();
  const paper = seatingPaper();
  const area = drawn.box || { x: 0, y: 0 };
  const stroke = [];
  walking.strokes.push(stroke);
  walking.on = true;

  const add = e => {
    const [cx, cy] = roomPoint(e);
    const last = stroke[stroke.length - 1];
    // Thin the samples: a pointer reports far more than a curve
    // needs, and the extra ones are what put kinks in it.
    if (last && Math.hypot(cx - last[0], cy - last[1]) < 8) return;
    stroke.push([cx - area.x, cy - area.y]);
    paintWalk();
    walkPast(cx, cy);
  };
  add(event);

  const up = () => {
    paper.removeEventListener("pointermove", add);
    paper.removeEventListener("pointerup", up);
    paper.removeEventListener("pointercancel", up);
    walking.on = false;
  };
  try { paper.setPointerCapture(event.pointerId); } catch (err) { /* fine */ }
  paper.addEventListener("pointermove", add);
  paper.addEventListener("pointerup", up);
  paper.addEventListener("pointercancel", up);
  return true;
}

function stopNumbering(keep) {
  /* Nothing is written until the last one is clicked. A half-finished
     order is not an order, and leaving the room half-renumbered
     because somebody changed their mind is worse than leaving it
     alone. */
  const section = currentSection();
  const taken = (numbering && numbering.taken) || [];
  numbering = null;
  walking = null;
  paintWalk();
  if (keep && section && taken.length) {
    if (printBy() === "group") {
      const rest = printOrder(section).filter(g => !taken.includes(g.id));
      taken.map(id => groupsOf(section).find(g => g.id === id))
        .filter(Boolean).concat(rest)
        .forEach((g, i) => { g.order = i + 1; });
    } else {
      const rest = roomRun(section).filter(id => !taken.includes(id));
      taken.concat(rest).forEach((id, i) => {
        const s = seatById(section, id);
        if (s) s.order = i + 1;
      });
    }
  }
  renderSeating();
}

function takeNext(id) {
  if (!numbering) return;
  const at = numbering.taken.indexOf(id);
  if (at >= 0) {
    /* Already counted, so this is a correction. Out it comes and
       everything after it shuffles up, which is the only reading of
       a second click that is any use -- the alternative is starting
       the whole run again because you went one table too far. */
    numbering.taken.splice(at, 1);
    renderSeating();
    return;
  }
  numbering.taken.push(id);
  const section = currentSection();
  const total = printBy() === "group"
    ? groupsOf(section).length : drawn.seats.length;
  if (numbering.taken.length >= total) { stopNumbering(true); return; }
  renderSeating();
}

async function askVersionCount(section) {
  /* The one place this window asks a question with a prompt. A field
     in the strip would be a control that is only ever used twice a
     term sitting on the edge for the rest of it. */
  const now = ((seatingRoom && seatingRoom.versions) || []).length;
  // `askFor`, not `window.prompt`. The pane suppresses the native one,
  // which returned null, which this function reads as "cancelled" --
  // so the control did nothing at all and said nothing about it.
  const said = await askFor({
    title: "How many different versions of the paper?",
    body: ["A table with more seats than there are versions will have "
           + "to repeat one."],
    value: String(now),
    yes: "Set versions",
  });
  if (said === null) return;
  const want = parseInt(said, 10);
  if (!Number.isFinite(want) || want < 1 || want > 26) {
    toast("Between 1 and 26 versions.", true);
    return;
  }
  seatingRoom.versions = ALPHABET.slice(0, want).split("");
  await spreadVersions(section);
}

function peopleActions(section) {
  /* What People can do to the room, as against what it can do to one
     person. The same corner button the other modes use, because it is
     the same question -- "what does this mode do that is not about a
     selection" -- and a second kind of menu would be a second thing
     to learn.

     Short: a shuffle, and a way out of the pins. Seating somebody is
     a click on the canvas and does not belong behind a button. */
  const held = pinnedSeats(section);
  const waiting = standingIn(section);
  const seated = (section.shapes || [])
    .flatMap(s => s.seats || []).filter(s => s.student && !s.pinned).length;

  /* Filling the room, emptying it, and stirring it: the three things
     that happen to a whole room of people rather than to one of
     them. In that order, because that is the order a term goes in. */
  const out = [];
  if (waiting.length)
    out.push({
      icon: "seatall", label: "Seat all",
      why: `${waiting.length} standing`,
      go: () => fillSeats({ students: waiting }),
    });
  out.push({
    icon: "dice", label: "Shuffle room",
    why: held.length ? `${held.length} pinned stay put` : "",
    go: () => shuffleSeats(),
  });
  if (seated)
    out.push({
      icon: "unseatall", label: "Unseat all",
      why: held.length ? `${held.length} pinned stay put` : "",
      go: () => fillSeats({ clear: true }),
    });
  if (held.length)
    out.push({
      icon: "pin", label: "Unpin all", solid: true,
      why: `${held.length} pinned`,
      go: () => {
        for (const seat of held) delete seat.pinned;
        renderSeating();
      },
    });

  /* Adding a person is roster work, not canvas work, which is why it
     is a row here rather than the corner button that Groups and Seats
     use to add a desk. In this app it goes to the Roster tab, which
     owns the list; in the standalone one it will open a form. */
  out.push({
    icon: "personadd", label: "Add person",
    why: "Opens the roster",
    go: () => { location.hash = "roster"; },
  });
  return out;
}

async function fillSeats(body, after) {
  /* Seat everybody, or stand everybody up. One call, because they are
     one request with the sign flipped, and both leave the room
     unsaved so Discard puts the morning back. */
  try {
    const out = await api("/api/seating/fill", Object.assign(
      { room: seatingRoom, section: seatingSection }, body));
    seatingRoom = out.room;
    picked = null;
    // The same tween a drag uses: people are somewhere else now, and
    // they should be seen going there.
    flipPeople(() => renderSeating());
    toast(out.note);
    if (after) after(out);
  } catch (err) { toast(err.message, true); }
}

async function shuffleSeats() {
  /* On the server, like the coloring and for the same reason: the
     rule here is that a button calls the function a command would.
     The rules a shuffle keeps -- step round the pinned, leave the
     rail standing, leave the letters on the chairs -- are worth
     testing, and a shuffle living in this file could not be. */
  try {
    const out = await api("/api/seating/shuffle", {
      room: seatingRoom,
      section: seatingSection,
    });
    seatingRoom = out.room;
    picked = null;
    // Shown moving rather than appearing moved. The same tween a
    // drag uses, because it is the same event from the room's point
    // of view: people are somewhere else now.
    flipPeople(() => renderSeating());
    toast(out.note);
  } catch (err) { toast(err.message, true); }
}

function drawPalette(section) {
  /* The furniture, in a column that grows up out of the plus at the
     end of the strip. Closed by default: an empty room needs it once
     and then you are arranging people, so it should not sit on the
     canvas for the rest of the hour. */
  const pal = document.getElementById("seat-palette");
  pal.textContent = "";
  const wanted = Boolean(section) && !projecting() && !upnext
    && (seatingMode === "groups" || seatingMode === "printing"
        || seatingMode === "people");
  if (!wanted) {
    pal.hidden = true;
    pal.classList.remove("open", "named");
    return;
  }
  // Kept in the layout while shut, so its height can be animated to
  // nothing rather than the island blinking out of existence.
  pal.hidden = false;
  const labelled = seatingMode === "printing" || seatingMode === "people";
  pal.classList.toggle("named", labelled);

  if (labelled) {
    /* Labelled, not silhouettes. The furniture can be a picture
       because a rectangle is what you are asking for; "spread the
       versions out" has no picture, and a row of mystery glyphs is
       the hidden menu this was meant to avoid. */
    const acts = seatingMode === "people" ? peopleActions(section)
                                         : printActions(section);
    for (const act of acts) {
      const b = el("button", "deskopt act");
      b.type = "button";
      b.title = act.why;
      b.appendChild(svgIcon(ICON[act.icon]));
      b.appendChild(el("span", "actname", act.label));
      /* A row with a value on the right is a setting; a row that is
         just a verb and its object is an action. Every menu in every
         application draws that distinction this way, and without it
         "Ordering by group" sat among four commands looking like a
         fifth one. The rule below it is the other half: the setting
         decides what the commands underneath say. */
      if (act.setting) b.classList.add("setting");
      // A few glyphs are drawn as filled shapes rather than line
      // art -- the push pin is a solid object, not an outline of one.
      if (act.solid) b.classList.add("solidicon");
      b.onclick = () => { if (!act.setting) paletteOpen = false; act.go(); };
      pal.appendChild(b);
      if (act.setting) pal.appendChild(el("div", "actrule"));
    }
    return;
  }

  for (const kind of paletteKinds()) {
    const spec = seatingState.shapes[kind];
    if (!spec) continue;
    const b = el("button", "deskopt");
    b.type = "button";
    // "an oval table", not "a oval table". Every label here starts
    // with a plain consonant or vowel, so the letter is enough.
    b.title = "Add a" + (/^[aeiou]/i.test(spec.label) ? "n " : " ")
      + spec.label;
    const tile = el("span", "desktile " + spec.css);
    tile.appendChild(shapeSilhouette(spec, TILE_SPAN).svg);
    /* A single desk and a 2x2 are the same silhouette, so the one
       that holds one person says so. The 2x2 says nothing, because
       it is not "a 2x2" so much as "a table", and it stretches to
       whatever size the room wants. */
    if (spec.seats && spec.seats.length === 1)
      tile.appendChild(el("span", "tileone", "1"));
    b.appendChild(tile);
    // Click to drop it in the middle, or drag it where you want it.
    b.onclick = () => { paletteOpen = false; addShape(section, kind); };
    b.onpointerdown = e => dragShapeOut(e, section, kind, spec);
    pal.appendChild(b);
  }
}

function dragShapeOut(event, section, kind, spec) {
  /* Pull a shape off the palette and put it where you let go.

     Clicking still works and still drops it in the middle of the
     view; this is the other half, and the one that answers "where
     does it go" before you commit to it.

     The ghost starts the size of the tile and grows to the size the
     shape will actually be, over the first moment of the drag. That
     is the part worth having: without it a 46px tile becomes a
     250-unit table the instant you move, which reads as the thing
     you grabbed being swapped for a different one. */
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (spaceDown) return;
  const btn = event.currentTarget;
  const from = btn.getBoundingClientRect();
  const start = [event.clientX, event.clientY];
  let ghost = null;

  const onMove = e => {
    if (!ghost) {
      if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 5) return;
      const scale = canvasScale();
      const grown = shapeSilhouette(
        spec, Math.max(spec.w, spec.h) * scale);
      ghost = el("div", "shapeghost");
      ghost.appendChild(grown.svg);
      ghost.style.width = from.width + "px";
      ghost.style.height = from.height + "px";
      document.body.appendChild(ghost);
      // Next frame, or the transition has no value to start from --
      // the same rule the drawers follow.
      requestAnimationFrame(() => {
        ghost.classList.add("grown");
        ghost.style.width = grown.w + "px";
        ghost.style.height = grown.h + "px";
      });
      paletteOpen = false;
      showOpen();
    }
    const box = ghost.getBoundingClientRect();
    ghost.style.left = (e.clientX - box.width / 2) + "px";
    ghost.style.top = (e.clientY - box.height / 2) + "px";
    seatingPaper().classList.toggle("dropping", overPaper(e));
  };

  const done = commit => {
    btn.releasePointerCapture?.(event.pointerId);
    btn.onpointermove = btn.onpointerup = btn.onpointercancel = null;
    seatingPaper().classList.remove("dropping");
    if (!ghost) return;                 // never travelled: the click runs
    ghost.remove();
    ghost = null;
    if (!commit) { renderSeating(); return; }
    addShape(section, kind, lastRoomPoint);
  };

  let lastRoomPoint = null;
  const track = e => { if (overPaper(e)) lastRoomPoint = roomPoint(e); };

  try { btn.setPointerCapture(event.pointerId); } catch (err) { /* fine */ }
  btn.onpointermove = e => { track(e); onMove(e); };
  btn.onpointerup = e => { track(e); done(true); };
  btn.onpointercancel = () => done(false);
}

function overPaper(event) {
  const box = seatingPaper().getBoundingClientRect();
  return event.clientX >= box.left && event.clientX <= box.right
    && event.clientY >= box.top && event.clientY <= box.bottom;
}

function paletteKinds() {
  /* One rectangle rather than four. `desk`, `table-1x2`, `table-2x2`
     and `table-1x3` are the same silhouette at four sizes; rooms that
     already use them still load, but there is no reason to choose
     between them in a palette when the thing you want is a rectangle
     of a particular size. `desk` stays because one chair and four is
     a difference in kind, not in size. */
  const all = Object.keys(seatingState.shapes);
  const drop = new Set(["table-1x2", "table-1x3"]);
  return all.filter(k => !drop.has(k));
}

function discardRoom() {
  seatingRoom = JSON.parse(JSON.stringify(seatingState.room));
  selected = null;
  picked = null;
  selectedChair = null;
  renderSeating();
}

// -------------------------------------------------------------- dragging --

function canvasScale() {
  /* The canvas is laid out at room size and CSS-scaled, so a pointer
     that moved N screen pixels moved N/scale room units. Measured off
     the DOM rather than read from `seatingZoom`, which is null while
     the zoom is "fit": one source of truth, and it cannot drift. */
  const canvas = seatingCanvas();
  return canvas.getBoundingClientRect().width / (canvas.offsetWidth || 1);
}

function roomPoint(event) {
  // The canvas is drawn from the content box's corner rather than from
  // (0, 0), so the origin goes back on here.
  const box = seatingCanvas().getBoundingClientRect();
  const scale = canvasScale();
  const area = drawn.box || { x: 0, y: 0 };
  return [(event.clientX - box.left) / scale + area.x,
          (event.clientY - box.top) / scale + area.y];
}

function liftGhost(element, event) {
  /* A copy that follows the pointer, in `document.body`.

     A copy and not the element itself, for two reasons: a transformed
     ancestor makes `position: fixed` behave like `absolute`, so
     anything left inside the scaled canvas cannot be pinned to the
     cursor; and leaving the original in place means a drag that ends
     nowhere has nothing to undo. The transform matches what was
     grabbed, so the ghost is the size of the card under the cursor. */
  const box = element.getBoundingClientRect();
  const ghost = element.cloneNode(true);
  ghost.className = element.className.replace("movable", "") + " ghost";
  ghost.style.width = element.offsetWidth + "px";
  ghost.style.height = element.offsetHeight + "px";
  ghost.style.transform = `scale(${box.width / (element.offsetWidth || 1)})`;
  document.body.appendChild(ghost);
  element.classList.add("lifted");
  return { ghost: ghost,
           hold: [event.clientX - box.left, event.clientY - box.top] };
}

function dropTarget(event, fromId) {
  /* Where a release would put this name: a chair, the unseated rail, or
     nowhere. Nearest chair to the *pointer*, so the chair you point at
     is the chair you get however you grabbed the card. Geometry rather
     than `elementFromPoint`, because the cards overhang each other and
     the ghost is under the cursor. */
  /* The rail's own box and not a pixel more.

     It used to claim fourteen pixels to its left as well, on top of a
     rail made of full-size cards, so the right-hand quarter of the
     canvas was "stand them up" -- and a group sitting near that edge
     could not be rearranged without somebody being evicted. The rail
     is narrow now and the slack is gone, which leaves a sliver down
     the right side that is only ever the rail itself. */
  const pen = seatingPen();
  const box = pen.getBoundingClientRect();
  if (!pen.hidden && event.clientX >= box.left
      && event.clientX <= box.right && event.clientY >= box.top
      && event.clientY <= box.bottom)
    return { kind: "pen" };

  /* The card you are over, not the nearest centre.

     Distance to a centre is the wrong measure for a rectangle: a
     point just past a card's short edge is nearer that card's centre
     than a point well inside its long edge is to its own. Measured
     against the box, with `REACH` of slack all round, the answer is
     the card under the pointer -- which is the one being aimed at. */
  const [cx, cy] = roomPoint(event);
  let best = null, near = Infinity;
  for (const chair of drawn.seats) {
    if (chair.id === fromId) continue;
    if (isPinned(chair.seat)) continue;    // not a place a name can land
    const dx = Math.max(Math.abs(cx - chair.x) - CARD_W / 2, 0);
    const dy = Math.max(Math.abs(cy - chair.y) - CARD_H / 2, 0);
    const out = Math.hypot(dx, dy);
    if (out <= REACH && out < near) { near = out; best = chair; }
  }
  return best ? { kind: "seat", chair: best } : null;
}

function markTarget(target, on) {
  if (!target) return;
  if (target.kind === "pen") seatingPen().classList.toggle("over", on);
  else if (drawn.cards[target.chair.id])
    drawn.cards[target.chair.id].classList.toggle("over", on);
}

function flipPeople(work, lifted) {
  /* Let a move be seen.

     Where every seated card is now, then the change, then put each
     card back where it was with a transform and take the transform
     off again -- the cards slide from the old place to the new under
     their own transition. FLIP: First, Last, Invert, Play.

     Tracked by **student**, not by seat. The cards are rebuilt by the
     render, and what the eye is following is a person changing
     chairs; tracking seats would animate the chairs, which do not
     move. */
  const before = new Map();
  for (const seat of drawn.seats) {
    const card = drawn.cards[seat.id];
    if (card && seat.seat.student)
      before.set(seat.seat.student, card.getBoundingClientRect());
  }
  /* A dragged person starts from where they were let go, not from the
     chair they left (DESIGN 48.4). The real card never moved -- the
     ghost did -- so the card's own box is the wrong start, and a card
     dragged from the unseated column had none and simply appeared. */
  if (lifted) before.set(lifted.who, lifted.box);

  work();

  const scale = canvasScale() || 1;
  for (const seat of drawn.seats) {
    const who = seat.seat.student;
    const card = drawn.cards[seat.id];
    if (!card || !who || !before.has(who)) continue;
    const was = before.get(who);
    const now = card.getBoundingClientRect();
    const dx = (was.left - now.left) / scale;
    const dy = (was.top - now.top) / scale;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    card.classList.add("flipping");
    card.style.transform = `translate(${dx}px, ${dy}px)`;
    // Read once so the browser takes the inverted position as the
    // start; without it the two writes collapse into no change and
    // nothing animates.
    void card.offsetWidth;
    card.classList.add("flipgo");
    card.style.transform = "";
    card.addEventListener("transitionend", () => {
      card.classList.remove("flipping", "flipgo");
    }, { once: true });
  }
}

function isPinned(seat) {
  return Boolean(seat && seat.pinned);
}

function pinnedSeats(section) {
  const out = [];
  for (const shape of (section && section.shapes) || [])
    for (const seat of shape.seats || []) if (isPinned(seat)) out.push(seat);
  return out;
}

function togglePin(seat) {
  /* On the card rather than in the drawer, because it is a fact about
     one person and the drawer is about the room. Pinning from a menu
     would mean choosing the person twice. */
  if (isPinned(seat)) delete seat.pinned;
  else seat.pinned = true;
  // Nothing marks this dirty: `sectionDirty` compares the room with
  // the one that was loaded, so changing it *is* the mark.
  renderSeating();
}

function movePerson(who, fromSeat, toSeat) {
  /* The whole of what a move is, in one place, so the drag and the
     click cannot drift into meaning different things.

     `toSeat` null is the unseated rail. Otherwise whoever was there
     takes the vacated chair -- a swap from a chair, and from the rail a
     plain displacement, where `fromSeat` is null and the sitter joins
     the standing.

     The letters are untouched on purpose: a version belongs to the
     chair, because the coloring is of the room, so two people trading
     places must not trade letters or a swap could seat the same paper
     next to itself. */
  /* A pinned chair is refused here and not only at the gestures.

     There are four ways to start a move -- drag a card, drop onto a
     card, click a name, click a chair -- and the affordances for all
     four are turned off elsewhere. This is the one place all four
     arrive at, so it is the one place where "pinned means pinned" is
     actually true rather than true four times over. */
  if (isPinned(fromSeat) || isPinned(toSeat)) return;

  if (!toSeat) {
    if (fromSeat) fromSeat.student = "";
    return;
  }
  const sat = toSeat.student;
  toSeat.student = who;
  if (fromSeat) fromSeat.student = sat;
}

function moveAndShow(fn, lifted) {
  // One wrapper, so a move made by a click and a move made by a drag
  // are seen to happen the same way. `lifted` is a drag's ghost, where
  // it was let go; a click has none.
  flipPeople(() => { fn(); renderSeating(); }, lifted);
}

function clickOn(from) {
  /* Click a name, then click a chair. Not a fallback for dragging --
     the classroom tools lead with it, and on a trackpad it is the
     easier of the two. Shares `movePerson` with the drag.

     Clicking the held name again puts it down, which is the undo
     anybody tries first. */
  const seat = from.seat || null;
  const who = seat ? seat.student : from.key;
  if (isPinned(seat)) return;      // neither a source nor a destination

  if (picked) {
    const held = picked;
    picked = null;
    const sameAgain = seat ? held.seat === seat : held.who === from.key;
    if (sameAgain) { renderSeating(); return; }
    moveAndShow(() => movePerson(held.who, held.seat, seat));
    return;
  }
  if (!who) return;              // an empty chair, with nothing in hand
  picked = { who: who, seat: seat };
  renderSeating();
}

function dragName(event, element, from) {
  /* Move a person. `from` is `{seat}` -- a chair in the room -- or
     `{key}` -- a card on the unseated rail. One function, because the
     two differ only at the ends. */
  if (event.pointerType === "mouse" && event.button !== 0) return;
  // Held space means "move the view", whatever the pointer is over.
  // Letting this run would move the thing instead of the room.
  if (spaceDown) return;
  event.preventDefault();

  const who = from.seat ? from.seat.student : from.key;
  const fromId = from.seat ? from.seat.id : null;
  const start = [event.clientX, event.clientY];
  let target = null, lift = null;

  const place = e => {
    /* Nothing happens until the pointer has travelled. Without this a
       plain click is a drop: in a 2x2 table the chair behind is within
       reach of a pointer that never moved, so clicking somebody would
       quietly swap them with the person behind them. */
    if (!lift) {
      if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 4) return;
      lift = liftGhost(element, event);
      /* The rail comes back for the length of the drag.

         It hides itself when everybody is seated, which is right --
         an empty rail is a box around nothing -- but `dropTarget`
         refuses a hidden one, so standing somebody up was impossible
         in exactly the room where it is most likely to be wanted: a
         full one. The comment on `drawPen` had claimed this worked
         for weeks. */
      if (from.seat && seatingMode === "people") {
        const pen = seatingPen();
        if (pen.hidden) { pen.hidden = false; pen.classList.add("waiting"); }
      }
    }
    lift.ghost.style.left = (e.clientX - lift.hold[0]) + "px";
    lift.ghost.style.top = (e.clientY - lift.hold[1]) + "px";
    const next = dropTarget(e, fromId);
    const same = next && target && next.kind === target.kind
      && (next.kind === "pen" || next.chair.id === target.chair.id);
    if (!same) {
      markTarget(target, false);
      target = next;
      markTarget(target, true);
    }
  };

  const finish = commit => {
    element.onpointermove = element.onpointerup = null;
    element.onpointercancel = null;
    // Never travelled, so it was a click. The two gestures share this
    // handler because the pointer cannot tell them apart until it moves.
    if (!lift) { if (commit) clickOn(from); return; }
    // Where it was let go, read before the ghost goes (DESIGN 48.4).
    const landed = lift.ghost.getBoundingClientRect();
    lift.ghost.remove();
    element.classList.remove("lifted");
    markTarget(target, false);
    seatingPen().classList.remove("waiting");   // `drawPen` decides again

    // Nowhere is a cancel, not an eviction. Losing somebody out of the
    // chart because a drop was a few pixels short is not a trade worth
    // making; standing them up has the rail for a target.
    if (!commit || !target) { renderSeating(); return; }
    picked = null;
    moveAndShow(() => movePerson(who, from.seat || null,
                                 target.kind === "pen" ? null
                                                       : target.chair.seat),
                { who: who, box: landed });
  };

  element.setPointerCapture(event.pointerId);
  element.onpointermove = who ? place : null;
  element.onpointerup = () => finish(true);
  // A cancel is the gesture being taken away -- a scroll starting, a
  // context menu, a pen leaving range. Not a quiet yes.
  element.onpointercancel = () => finish(false);
}

//: As big as a room is ever allowed to get, in room units. Only a
//: runaway drag reaches it; it is here so one cannot leave a room
//: ten thousand desks wide that nothing can be fitted to again.
const ROOM_MAX = 12000;

function clampShape(section, spec, x, y) {
  /* Snapped to the grid, and nothing else. The canvas has no edges.

     It used to clamp to `section.canvas`, 1200 by 800 -- about four
     tables across. Growing the right and bottom edges fixed half of
     it and left the other half, because a room still could not be
     extended up or to the left: the origin sat at (0, 0) and the
     clamp floored everything at it.

     **Coordinates may be negative.** Nothing in the model minds --
     a position is two numbers and `room.check` has never asked for
     a sign -- and nothing in the view minds either, because fitting
     and centring measure the content's own box and subtract its
     corner. The declared size stays as a record of how far the room
     reaches from the origin, and is no longer a fence.

     What keeps a runaway drag recoverable is not a wall but Fit,
     which frames whatever is actually there. */
  const size = section.canvas || (section.canvas = { width: 1200,
                                                     height: 800 });
  const fit = (v, span, axis) => {
    const want = Math.round(v / GRID) * GRID;
    // The stored size is a record of how far the room reaches, not a
    // fence. It only ever grows, and only on the side that can be
    // measured from the origin.
    const edge = want + span / 2;
    if (edge > size[axis])
      size[axis] = Math.min(ROOM_MAX, Math.ceil(edge / GRID) * GRID);
    return want;
  };
  return [fit(x, spec.w, "width"), fit(y, spec.h, "height")];
}

function dragShape(event, section, shape) {
  /* Move a desk, and everyone at it. The desk itself moves rather than
     a ghost: a card is transferred and wants a ghost, but a desk is
     being positioned and watching it go is the point. */
  if (event.pointerType === "mouse" && event.button !== 0) return;
  // Held space means "move the view", whatever the pointer is over.
  // Letting this run would move the thing instead of the room.
  if (spaceDown) return;
  const owner = groupFor(section, shape);
  if (addToBand(event, owner ? owner.id : shape.id)) return;
  event.preventDefault();
  const spec = seatingState.shapes[shape.kind];
  if (!spec) return;

  /* The wrap is what gets moved; the silhouette inside it is what
     takes the keyboard.

     `preventDefault` above cancels the browser's own focus-on-click,
     and this used to call `focus()` on the wrap -- which carries no
     `tabindex`, so the call did nothing and the arrow keys never
     reached the handler. They are advertised in the mode's own
     description and have never once worked. */
  const box = drawn.shapes[shape.id];       // the wrap, not the silhouette
  (box.querySelector(".shape") || box).focus();
  const [sw, sh] = shapeSize(shape);
  const scale = canvasScale();
  const start = [event.clientX, event.clientY];
  const home = shape.at.slice();

  /* Everything that travels with this drag.

     One desk normally; the whole catch when the desk you took hold of
     is part of a banded set. Picking one up and leaving the other
     five behind would make the band a selection you can only delete,
     which is half a selection. */
  const caught = banded.includes(
    (groupOfSeat(section)[(shape.seats || [])[0] &&
                          (shape.seats || [])[0].id] || {}).id);
  const party = [shape];
  if (caught)
    for (const id of banded) {
      const group = groupsOf(section).find(g => g.id === id);
      for (const other of group ? shapesHolding(section, group) : [])
        if (other !== shape && !party.includes(other)) party.push(other);
    }
  /* A merged group travels whole, band or no band. Its desks were
     told to behave as one thing, and dragging one of them away from
     the others would be the one gesture that forgets it. */
  if (!caught)
    for (const other of shapesOfGroup(section, owner))
      if (other !== shape && !party.includes(other)) party.push(other);
  const alsoHome = party.map(s => s.at.slice());

  const mine = [];
  for (const s of party) for (const seat of s.seats || []) mine.push(seat.id);
  const riding = mine.map(id => drawn.cards[id]).filter(Boolean);
  // A label whose group sits entirely on the desks being moved travels
  // with them. One spanning a desk left behind stays and snaps on
  // release, because half of it is not moving and there is no honest
  // place to put it.
  const tags = drawn.labels
    .filter(l => l.seats.every(id => mine.includes(id)))
    .map(l => l.el);
  const held = [...riding, ...tags].map(n => [n, n.offsetLeft, n.offsetTop]);
  const others = party.slice(1).map(s => [drawn.shapes[s.id], s]);
  const ox = drawn.box ? drawn.box.x : 0, oy = drawn.box ? drawn.box.y : 0;

  box.classList.add("dragging");
  let moved = false;

  const place = e => {
    if (Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 4) return;
    moved = true;
    const rawx = home[0] + (e.clientX - start[0]) / scale;
    const rawy = home[1] + (e.clientY - start[1]) / scale;
    /* A neighbour's centre line first, the grid second -- the same
       order the seats use, and for the same reason: the grid is
       always within half a cell and would always win. Only for a
       single desk; dragging a banded set moves them as one and
       snapping the leader would shear the set. */
    const [gx, gy] = party.length > 1 ? [null, null]
      : alignShape(shape.id, rawx, rawy);
    showGuides(gx, gy);
    const to = clampShape(section, { w: sw, h: sh },
                          gx !== null ? gx : rawx,
                          gy !== null ? gy : rawy);
    box.style.left = (to[0] - sw / 2 - ox) + "px";
    box.style.top = (to[1] - sh / 2 - oy) + "px";
    for (const [node, left, top] of held) {
      node.style.left = (left + to[0] - home[0]) + "px";
      node.style.top = (top + to[1] - home[1]) + "px";
    }
    shape.at = to;
    /* The rest of the catch, by the same delta.

       Clamped as one: moving the others by the leader's clamped delta
       keeps the set rigid, where clamping each against the canvas
       separately would squash them together at the edge. A desk may
       end up slightly outside, which is visible and draggable back --
       a set that silently changed shape would not be. */
    const dx = to[0] - home[0], dy = to[1] - home[1];
    others.forEach(([node, other], i) => {
      other.at = [alsoHome[i + 1][0] + dx, alsoHome[i + 1][1] + dy];
      if (!node) return;
      const [ow, oh] = shapeSize(other);
      node.style.left = (other.at[0] - ow / 2 - ox) + "px";
      node.style.top = (other.at[1] - oh / 2 - oy) + "px";
    });
  };

  const finish = commit => {
    box.onpointermove = box.onpointerup = box.onpointercancel = null;
    box.classList.remove("dragging");
    // `place` writes straight to the model as the desk moves, so
    // putting it back is the undo.
    hideGuides();
    if (!commit) {
      shape.at = home;
      others.forEach(([, other], i) => { other.at = alsoHome[i + 1]; });
    }
    if (!moved) {
      // A click in Desks mode still selects, the way it does in the
      // other modes: one gesture should not mean nothing here.
      if (commit) {
        const group = (shape.seats || [])
          .map(x => groupOfSeat(section)[x.id]).find(Boolean);
        choose(group, shape);
      }
      return;
    }
    renderSeating();
    const again = drawn.shapes[shape.id];
    if (again) again.focus();               // the re-draw threw focus away
  };

  box.setPointerCapture(event.pointerId);
  box.onpointermove = place;
  box.onpointerup = () => finish(true);
  box.onpointercancel = () => finish(false);
}

function nudgeShape(event, section, shape) {
  /* Arrow keys, because a mouse is bad at the last few units and lining
     two desks up is most of drawing a room. Shift is the fine step, not
     the coarse one: the grid is the default and precision is the ask. */
  const step = event.shiftKey ? 1 : GRID;
  const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0],
               ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
  if (!by) return;
  event.preventDefault();
  if (!seatingState.shapes[shape.kind]) return;
  const [w, h] = shapeSize(shape);
  // Off-grid on purpose with shift held: snapping first would eat the
  // nudge whole, since one unit rounds back to where it started.
  const to = [shape.at[0] + by[0], shape.at[1] + by[1]];
  shape.at = event.shiftKey
    ? to : clampShape(section, { w: w, h: h }, to[0], to[1]);
  renderSeating();
  // The render replaced the element, so the focus has to be put back
  // on the new one or the second arrow press goes nowhere.
  const again = drawn.shapes[shape.id];
  if (again) (again.querySelector(".shape") || again).focus();
}

// ------------------------------------------------------------------ zoom --

function freeBand(paper) {
  /* The rectangle the room is fitted into, and the rectangle it is
     centred in. One function, because those have to be the same
     rectangle: a room fitted to one and centred in another is a room
     that is neither fitted nor centred, which is how the first draft
     ended up tucked under the mode rail.

     The unseated rail is a real column and takes real width. The
     islands float over the canvas by design, but they float over
     exactly the corners a fitted room would otherwise use, so the
     band stops short of them -- a name you cannot read because the
     section buttons are sitting on it is not a fitted room either.

     `offsetWidth` rather than `.hidden` for the unseated rail: the
     projector hides it with CSS and leaves the attribute alone, so
     asking the attribute would reserve a gutter for something that is
     not on screen. */
  if (projecting())
    return { x: 14, y: 14,
             w: Math.max(80, paper.clientWidth - 28),
             h: Math.max(80, paper.clientHeight - 60) };

  /* Measured, not guessed.

     These were three constants -- 62 at the top, 130 at the bottom,
     and the rail's width plus 22 -- and the bottom one was the worst
     of them: 130 is the strip *and* the mode rail, so in a mode with
     nothing selected there is no strip and eighty pixels of the band
     were reserved for a thing that is not on screen. The room fitted
     into what was left and sat in the middle of it, which put a hand's
     width of empty canvas between the room and the islands and made
     the room smaller than it needed to be.

     Asking the elements costs one layout read per fit and cannot
     drift: a drawer that opens, a strip that appears, a rail that
     comes and goes are all already in the DOM when this is called. */
  const box = paper.getBoundingClientRect();
  const reach = (selector, side) => {
    let most = 0;
    for (const node of document.querySelectorAll(selector)) {
      // A hidden island has no box, so it reserves nothing.
      if (!node.offsetWidth && !node.offsetHeight) continue;
      const r = node.getBoundingClientRect();
      most = Math.max(most,
                      side === "top" ? r.bottom - box.top
                      : side === "bottom" ? box.bottom - r.top
                      : box.right - r.left);
    }
    return most > 0 ? most + 12 : 0;
  };
  const top = Math.max(14, reach(".at-tl, .at-tr", "top"));
  const bottom = Math.max(14, reach("#seat-bottom, .at-bl, .plusbtn",
                                    "bottom"));
  const side = reach("#seat-pen", "right");
  return {
    x: 14,
    y: top,
    w: Math.max(80, paper.clientWidth - side - 28),
    h: Math.max(80, paper.clientHeight - top - bottom),
  };
}

function fitZoom(paper, area) {
  /* Both axes, not just the width -- fitting the width alone left a
     tall room scrolling, which is not what "fit" offers to do. The cap
     is 4 rather than 1: on a projector the room should be blown up past
     life size, and refusing to go over 100% was most of why a small
     class filled a quarter of the screen. */
  /* Nothing to fit, so nothing to scale: life size.

     Fitting the placeholder box would be fitting a number this file
     made up, and it showed -- a new room opened at 19% against the
     declared canvas, and at 44% against the placeholder. Neither
     means anything, and both make the first desk you drop too small
     to work with. 100% does mean something. */
  if (area.empty) return 1;
  const band = freeBand(paper);
  return Math.min(4, Math.max(0.05,
    Math.min(band.w / area.w, band.h / area.h)));
}

function applyZoom(section) {
  const canvas = seatingCanvas();
  const box = document.getElementById("canvasbox");
  const paper = seatingPaper();
  const area = (drawn.box && drawn.box.w) ? drawn.box : contentBox(section);

  const zoom = seatingZoom === null ? fitZoom(paper, area) : seatingZoom;
  canvas.style.transform = `scale(${zoom})`;
  // Published so anything drawn inside the canvas can hold a real
  // on-screen thickness -- the alignment guides do.
  canvas.style.setProperty("--z", zoom);
  // The drawn route is a sibling of the canvas rather than a child --
  // an SVG cannot live inside it and keep its own coordinates -- so
  // it is given the same scale by hand.
  for (const id of ["seat-walk", "seat-bandlayer"]) {
    const layer = document.getElementById(id);
    if (layer) layer.style.transform = `scale(${zoom})`;
  }
  // The box carries the scaled size, because a scaled element's own
  // layout box is still its unscaled one and nothing downstream could
  // tell how big the room had become.
  box.style.width = Math.round(area.w * zoom) + "px";
  box.style.height = Math.round(area.h * zoom) + "px";
  document.getElementById("seat-zoom").textContent =
    Math.round(zoom * 100) + "%";
  placeBox(zoom, area);
}

function placeBox(zoom, area) {
  /* Where the room sits: the middle of the free band, plus however far
     it has been dragged.

     The same arithmetic at every window size, which is the point. The
     old layout centred with `margin: auto` and then overrode one side
     of that margin to clear the unseated rail, and an `auto` margin
     with one side pinned is not centring at all -- it is alignment
     against the pinned side. Resizing the window therefore walked the
     room to the right edge. Centre is now a number this function
     computes, so it cannot be turned into an edge by something else. */
  const paper = seatingPaper();
  const band = freeBand(paper);
  const w = area.w * zoom, h = area.h * zoom;
  clampPan(paper, band, w, h);
  /* Not rounded. A whole-pixel position loses up to half a pixel
     each time it is set, and zooming at the pointer reads the
     position back to work out what is under the cursor -- so the
     loss went round the loop and the point crept, about two room
     units over eight wheel clicks. Sub-pixel positions cost nothing
     and the drift is gone. */
  const box = document.getElementById("canvasbox");
  box.style.left = (band.x + (band.w - w) / 2 + pan.x).toFixed(2) + "px";
  box.style.top = (band.y + (band.h - h) / 2 + pan.y).toFixed(2) + "px";
  paintPaper(zoom);
}

function clampPan(paper, band, w, h) {
  /* Pan as far as you like, until the room would leave.

     KEEP pixels of it stay on the paper in every direction. Without a
     stop there is a flick of the wrist that loses the room entirely
     and leaves a blank grid with no clue which way to drag back; with
     one you can still reach any corner, because the limit is computed
     from the room's own size rather than from a fixed box. Nothing in
     normal use touches it. */
  const KEEP = 110;
  const span = (size, at, bandSize, full) => {
    const keep = Math.min(KEEP, size);
    const home = at + (bandSize - size) / 2;
    return [keep - size - home, full - keep - home];
  };
  const [lox, hix] = span(w, band.x, band.w, paper.clientWidth);
  const [loy, hiy] = span(h, band.y, band.h, paper.clientHeight);
  pan.x = Math.min(Math.max(pan.x, lox), hix);
  pan.y = Math.min(Math.max(pan.y, loy), hiy);
}

function paintPaper(zoom) {
  /* The grid and the dots are one pattern on the paper, not two.

     They used to be separate: dots every 26 screen pixels on the
     paper, grid lines every 20 room units on the canvas. So they
     never lined up, the dots did not move with the room, and the grid
     stopped at the edge of the furniture -- which made the room look
     like it sat on a mat rather than on a floor.

     Both are on the paper now, laid out from the room's own origin at
     the room's own step, so they tile for ever and the dots land on
     the intersections because they are measured from the same corner. */
  const paper = seatingPaper();
  const canvas = seatingCanvas();
  const step = GRID * zoom;
  if (!(step > 1.5)) { paper.style.backgroundImage = "none"; return; }

  // Where room (0, 0) falls on the paper, so the pattern is pinned to
  // the room and travels with it rather than to the scrolling box.
  const pb = paper.getBoundingClientRect();
  const cb = canvas.getBoundingClientRect();
  const area = drawn.box || { x: 0, y: 0 };
  const x0 = cb.left - pb.left - area.x * zoom;
  const y0 = cb.top - pb.top - area.y * zoom;
  const at = (v, s) => (((v % s) + s) % s);
  const big = step * 5;

  const fine = "oklch(0.905 0.005 255)";
  const bold = "oklch(0.850 0.007 255)";
  const dot = "oklch(0.800 0.008 255)";
  const gridded = !upnext
    && (seatingMode === "groups" || seatingMode === "seats");

  const layers = [], sizes = [], spots = [];
  if (gridded && !projecting()) {
    layers.push(`linear-gradient(to right, ${fine} 1px, transparent 1px)`,
                `linear-gradient(to bottom, ${fine} 1px, transparent 1px)`,
                `linear-gradient(to right, ${bold} 1px, transparent 1px)`,
                `linear-gradient(to bottom, ${bold} 1px, transparent 1px)`);
    sizes.push(`${step}px ${step}px`, `${step}px ${step}px`,
               `${big}px ${big}px`, `${big}px ${big}px`);
    spots.push(`${at(x0, step)}px 0`, `0 ${at(y0, step)}px`,
               `${at(x0, big)}px 0`, `0 ${at(y0, big)}px`);
  }
  /* The dots sit on the heavy intersections, which is what makes them
     read as part of the grid rather than as a second pattern beside it.

     Half a tile back, and that is the whole fix. A linear gradient
     starts drawing at its tile's edge, so a 1px line lands on the
     background position. A radial gradient is centred in its tile, so
     the same position puts the dot half a cell away from the line it
     is meant to sit on -- which is exactly what it was doing, at the
     right spacing, in the middle of every heavy square. The extra half
     pixel aims at the middle of the 1px line rather than its left
     edge. */
  const mid = big / 2 - 0.5;
  layers.push(`radial-gradient(${dot} 1.4px, transparent 1.5px)`);
  sizes.push(`${big}px ${big}px`);
  spots.push(`${at(x0 - mid, big)}px ${at(y0 - mid, big)}px`);

  paper.style.backgroundImage = layers.join(", ");
  paper.style.backgroundSize = sizes.join(", ");
  paper.style.backgroundPosition = spots.join(", ");
}

function bandKind() {
  /* Which modes have a selection to make with a rectangle.

     Not while Up Next or the projector is on: those are ways of
     *showing* the room and nothing in them is selectable, so a drag
     there is a drag of the view. The mode underneath is untouched --
     Up Next over Groups is still Groups when you leave -- which is
     why this has to ask about the overlay and not only the mode. */
  if (showing()) return null;
  return seatingMode === "groups" ? "group"
    : seatingMode === "seats" ? "seat" : null;
}

/* Whatever a single pointer started on the paper -- a pan or a band --
   and how to call it off. Set while such a gesture is live; `twoFinger`
   calls it when a second finger lands, because the one-finger gesture
   is not what the user is doing any more. A plain teardown and not the
   normal ending: ending a pan that never travelled clears the
   selection, and a pinch is not a click on bare paper. */
let endGesture = null;

function bandPaper(event) {
  /* Drag a rectangle round things.

     The default for a plain drag on the canvas, which is what every
     other canvas application does -- and panning, which used to be
     the default here, moves onto the space bar beside them.

     People mode has no band. Moving one person is the whole of that
     mode's vocabulary and a rectangle round four of them would have
     nothing to offer afterwards. */
  const kind = bandKind();
  if (!kind) return false;
  event.preventDefault();
  const paper = seatingPaper();
  const band = document.getElementById("seat-band");
  const area = drawn.box || { x: 0, y: 0 };
  const from = roomPoint(event);
  const add = event.shiftKey ? banded.slice() : [];
  let moved = false;

  const boxOfKind = id => {
    if (kind === "seat") {
      const s = drawn.seats.find(x => x.id === id);
      return s && { x0: s.x - CARD_W / 2, x1: s.x + CARD_W / 2,
                    y0: s.y - CARD_H / 2, y1: s.y + CARD_H / 2 };
    }
    const section = currentSection();
    const group = groupsOf(section).find(g => g.id === id);
    const ids = (group && group.seats || []).filter(i => drawn.cards[i]);
    if (!ids.length) return null;
    const pts = ids.map(i => drawn.seats.find(s => s.id === i));
    return { x0: Math.min(...pts.map(p => p.x)) - CARD_W / 2,
             x1: Math.max(...pts.map(p => p.x)) + CARD_W / 2,
             y0: Math.min(...pts.map(p => p.y)) - CARD_H / 2,
             y1: Math.max(...pts.map(p => p.y)) + CARD_H / 2 };
  };

  const everything = () => kind === "seat"
    ? drawn.seats.map(s => s.id)
    : groupsOf(currentSection()).map(g => g.id);

  const move = e => {
    /* This pointer only. A second finger on the paper dispatches here
       too, and its position was being read as this one having
       travelled -- so a pinch in Groups or Seats stretched the band
       out to the other finger instead of zooming. */
    if (e.pointerId !== event.pointerId) return;
    const to = roomPoint(e);
    if (!moved && Math.hypot(to[0] - from[0], to[1] - from[1]) < 4) return;
    moved = true;
    const x0 = Math.min(from[0], to[0]), x1 = Math.max(from[0], to[0]);
    const y0 = Math.min(from[1], to[1]), y1 = Math.max(from[1], to[1]);
    band.hidden = false;
    band.style.left = (x0 - area.x) + "px";
    band.style.top = (y0 - area.y) + "px";
    band.style.width = (x1 - x0) + "px";
    band.style.height = (y1 - y0) + "px";
    /* Touched, not enclosed. A band has to be drawn round a whole
       table to catch it if enclosure is the rule, and at a zoom where
       the table is bigger than the window that cannot be done at
       all. */
    const hit = everything().filter(id => {
      const b = boxOfKind(id);
      return b && b.x0 < x1 && x0 < b.x1 && b.y0 < y1 && y0 < b.y1;
    });
    banded = add.concat(hit.filter(id => !add.includes(id)));
    renderSeating();
  };

  // The teardown on its own, so a pinch can take the gesture away
  // without also running what a finished band does.
  const stop = () => {
    paper.removeEventListener("pointermove", move);
    paper.removeEventListener("pointerup", done);
    paper.removeEventListener("pointercancel", done);
    band.hidden = true;
    if (endGesture === stop) endGesture = null;
  };

  const done = e => {
    if (e && e.pointerId !== event.pointerId) return;
    stop();
    if (!moved) {
      // A press that did not travel is a press on bare paper, which
      // has always meant "nothing is selected now".
      banded = [];
      if (closeDrawers()) showOpen();
      selected = null;
      selectedChair = null;
    }
    renderSeating();
  };

  try { paper.setPointerCapture(event.pointerId); } catch (err) { /* fine */ }
  paper.addEventListener("pointermove", move);
  paper.addEventListener("pointerup", done);
  paper.addEventListener("pointercancel", done);
  endGesture = stop;
  return true;
}

function panPaper(event) {
  /* Take hold of the room and move it. The only way to see past the
     edge of the window now that there are no scrollbars -- and the
     reason there are none, because two ways to do one thing is one
     too many and the strips cost real room.

     A press that does not travel is still a click, and clicking bare
     paper still clears the selection. Four pixels of slack, the same
     threshold the name cards use, because a mouse drifts a little
     while a button is going down and a click that cleared nothing
     would feel broken.

     Nothing here re-renders. `applyZoom` moves and repaints, and the
     element holding the pointer capture is the paper itself, which no
     redraw replaces -- the lesson from the resize grips, which died
     after a millimetre because a `pointermove` handler rebuilt the
     node under the pointer. */
  if (event.pointerType === "mouse" && event.button !== 0
      && event.button !== 1) return;
  event.preventDefault();
  const paper = seatingPaper();
  const from = [event.clientX, event.clientY];
  const start = { x: pan.x, y: pan.y };
  let moved = false;
  try { paper.setPointerCapture(event.pointerId); } catch (err) { /* fine */ }

  const onMove = e => {
    /* This pointer only.

       Pointer capture does not do this for you: it redirects the
       captured pointer to this element, it does not stop any other
       pointer arriving here as well. So a second finger's position
       was read as this one having travelled, and the room jumped by
       the distance between the fingers -- a hundred and ten pixels
       an event, measured. */
    if (e.pointerId !== event.pointerId) return;
    const dx = e.clientX - from[0], dy = e.clientY - from[1];
    if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    moved = true;
    paper.classList.add("panning");
    pan.x = start.x + dx;
    pan.y = start.y + dy;
    const section = currentSection();
    if (section) applyZoom(section);
  };
  const stop = () => {
    paper.removeEventListener("pointermove", onMove);
    paper.removeEventListener("pointerup", done);
    paper.removeEventListener("pointercancel", done);
    paper.classList.remove("panning");
    if (endGesture === stop) endGesture = null;
  };

  const done = e => {
    if (e && e.pointerId !== event.pointerId) return;
    stop();
    if (moved) return;                   // it was a drag, not a click
    const wasOpen = closeDrawers();      // the plus, the modes, the menus
    if (wasOpen) showOpen();
    if (selected || selectedChair || wasOpen) {
      selected = null;
      selectedChair = null;
      renderSeating();
    }
  };
  endGesture = stop;
  paper.addEventListener("pointermove", onMove);
  paper.addEventListener("pointerup", done);
  paper.addEventListener("pointercancel", done);
}

const touching = new Map();      // pointerId -> last client point

function twoFinger(event) {
  /* Two fingers pan, and spreading them zooms.

     The touch answer to the space bar, and the one every map and
     photo viewer has taught: one finger does the tool, two move the
     view.

     Panning and zooming are **one statement**, not two added
     together: the room point under the midpoint of the fingers stays
     under the midpoint of the fingers. Fingers that slide carry the
     room; fingers that spread zoom about themselves; doing both does
     both. The version this replaced added a translation and then
     scaled `pan` by the zoom ratio, and scaling `pan` holds the
     middle of the *window* still -- so a pinch anywhere but the
     centre of the screen pulled the room out from under the hand.
     Measured at a hundred and seventeen pixels over four moves. */
  const paper = seatingPaper();
  touching.set(event.pointerId, [event.clientX, event.clientY]);
  if (touching.size !== 2) return false;
  /* The first finger started a pan or a band on its way in, and that
     is not what is happening any more. Called off rather than left
     to run: it listens on the same element, so it was reading these
     moves too and fighting this handler for `pan`. */
  if (endGesture) endGesture();

  const spread = () => {
    const [a, b] = [...touching.values()];
    return { gap: Math.hypot(a[0] - b[0], a[1] - b[1]),
             mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  };
  let last = spread();

  const move = e => {
    if (!touching.has(e.pointerId)) return;
    touching.set(e.pointerId, [e.clientX, e.clientY]);
    if (touching.size !== 2) return;
    const section = currentSection();
    if (!section) return;
    const now = spread();
    // Read against the layout as it stands, before anything moves.
    const anchor = roomPoint({ clientX: last.mid[0], clientY: last.mid[1] });
    if (last.gap > 10 && now.gap > 10)
      seatingZoom = Math.min(4, Math.max(0.15,
                                         zoomNow() * (now.gap / last.gap)));
    applyZoom(section);
    holdPoint(section, anchor, now.mid);
    last = now;
  };
  const up = e => {
    touching.delete(e.pointerId);
    if (touching.size < 2) {
      paper.removeEventListener("pointermove", move);
      paper.removeEventListener("pointerup", up);
      paper.removeEventListener("pointercancel", up);
    }
  };
  paper.addEventListener("pointermove", move);
  paper.addEventListener("pointerup", up);
  paper.addEventListener("pointercancel", up);
  return true;
}

function zoomNow() {
  const section = currentSection();
  if (!section) return 1;
  const area = (drawn.box && drawn.box.w) ? drawn.box : contentBox(section);
  return seatingZoom === null ? fitZoom(seatingPaper(), area) : seatingZoom;
}

function zoomBy(step) {
  // Proportional, not additive: a tenth of a point is a third of the
  // picture at 30% and a fortieth of it at 400%.
  zoomTo(zoomNow() * (step > 0 ? 1.25 : 0.8));
}

function holdPoint(section, room, at) {
  /* Move `pan` until room point `room` draws at screen point `at`.

     Measure and correct rather than solve. Solving for `pan` in
     closed form has to be right about every rectangle in the chain
     and was not -- a measured rect is snapped to the device grid and
     a computed one is not, which left an eighth of a pixel a click,
     always the same way, so ten clicks walked the subject off the
     cursor. Correcting by the measured gap is a fixed point: each
     pass divides what is left by a large factor and two reach the
     hundredth of a pixel this stops at, and it does not matter which
     of the measurements was the inaccurate one.

     The gap goes straight into `pan` because both are in screen
     pixels -- no conversion, so no scale to get wrong. An earlier
     version measured in room units and multiplied, which is
     dimensionally right and left a residue every pass, so the loop
     had nothing to converge on.

     Used by the wheel and by the pinch. It was written for the wheel
     and the pinch did not get it, which is the whole reason this is
     a function with a name. */
  for (let pass = 0; pass < 5; pass++) {
    const canvas = seatingCanvas().getBoundingClientRect();
    const z = canvasScale();
    const area = drawn.box || { x: 0, y: 0 };
    const dx = at[0] - (canvas.left + (room[0] - area.x) * z);
    const dy = at[1] - (canvas.top + (room[1] - area.y) * z);
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) break;
    pan.x += dx;
    pan.y += dy;
    applyZoom(section);
  }
}

function zoomTo(want, at) {
  /* `at` is a point on screen to hold still -- the pointer, for the
     wheel. Without it the zoom is about the middle of the window,
     which is right for the buttons and wrong for a wheel: what you
     are pointing at is what you want to get closer to, and every
     other canvas works that way.

     The room point under the cursor is found before the change and
     put back under it afterwards by solving for `pan`, which is the
     only unknown in where the box lands. */
  const section = currentSection();
  if (!section) return;
  const now = zoomNow();
  const next = Math.min(4, Math.max(0.15, want));
  if (at && next !== now) {
    /* Note the room point under the cursor, change the zoom, and
       put that point back under the cursor. Why it is done by
       measuring rather than by solving is on `holdPoint`. */
    const was = roomPoint({ clientX: at[0], clientY: at[1] });
    seatingZoom = next;
    applyZoom(section);
    holdPoint(section, was, at);
    return;
  }
  /* Zoom about the middle of the window, so whatever you were looking
     at is still in front of you afterwards. Both the home position and
     the pan scale with the zoom, so holding the middle fixed works out
     to scaling the pan by the same ratio -- no screen-to-room
     conversion needed. */
  pan.x *= next / now;
  pan.y *= next / now;
  seatingZoom = next;
  applyZoom(section);
}

// ------------------------------------------------------------- projector --

function presentKeys(event) {
  if (document.getElementById("view-seating").hidden) return;
  if (event.key === "Escape" && !projecting()) {
    // The quasimode first: it is the most temporary thing on screen,
    // so it is the thing Escape is most likely to be aimed at.
    /* Anything open closes first. Escape means "put back what just
       appeared", and what just appeared is whatever is in front. */
    if (numbering) { stopNumbering(false); return; }
    if (closeDrawers()) { showOpen(); return; }
    if (picked) { picked = null; renderSeating(); return; }

    if (selected) { selected = null; renderSeating(); }
    return;
  }
  // Space picks the next one. The one key a person has a free hand for
  // while standing at the front, and it works whether or not the room
  // is on the projector.
  /* `event.target` is the document itself when nothing has focus, and
     a document has no `closest` -- which threw, and silently took the
     whole handler with it. Guarded rather than assumed: a keydown's
     target is not always an element. */
  const onControl = event.target instanceof Element
    && event.target.closest("input, button");

  /* The arrows walk the Up Next line, and space goes forward.

     They used to change section while presenting, which was the wrong
     thing for the arrow keys to do: a projected chart is one room, and
     there is no moment at the front of a class where the next thing
     you want is the other section. Switching rooms is a decision taken
     before you start, with the controls up. */
  const step = { ArrowRight: 1, ArrowDown: 1, PageDown: 1,
                 " ": 1, Enter: 1,
                 ArrowLeft: -1, ArrowUp: -1, PageUp: -1 }[event.key];
  if (upnext && step && !onControl) {
    event.preventDefault();
    upnextStep(step);
    return;
  }
  if (!projecting()) return;
  if (event.key === "Escape") { setProjecting(false); return; }
}

function onFullscreenChange() {
  // Leaving by the browser's own Escape has to leave the mode too, or
  // the chrome stays hidden with no way back.
  // Leaving fullscreen by the browser's own Escape is only about
  // fullscreen now; projector mode is a separate switch and stays
  // where it was put.
  paintChrome();
  sizeSeating();
  refit();
  if (seatingRoom) renderSeating();
}

// -------------------------------------------------------- load and save --

async function loadSeating() {
  // Unsaved work survives switching tabs and coming back: this runs on
  // every visit, not only the first.
  const keep = seatingDirty() ? seatingRoom : null;
  try {
    seatingState = await api("/api/seating", {});
  } catch (err) { toast(err.message, true); return; }
  seatingRoom = keep || JSON.parse(JSON.stringify(seatingState.room));
  /* A course whose roster names its sections does not have to be
     asked to make them. The rooms arrive unsaved, like a shuffle, so
     Discard still puts it back and nothing is written by looking.

     Quietly: this is the state the tab should already have been in,
     not an action somebody took. */
  if (!(seatingRoom.sections || []).length) await startRoom(true);
  sizeSeating();
  renderSeating();
}

async function saveSeating(only) {
  /* `only` is a section index, or undefined for the lot.

     What goes to the server is a whole room either way -- the file is
     one document and `room.check` has to see all of it -- but a room
     built from the saved copy with one section swapped in means only
     that section's edits land. */

  /* A seating save reaches into the Print tab: the print order comes
     from this chart, and so does the version letter each seat gives,
     which a print draft may hold overrides against. `okDespitePending`
     lives in app.js -- the two scripts share one scope -- and asks
     **only** when something is actually held elsewhere. */
  if (typeof okDespitePending === "function") {
    const go = await okDespitePending(
      "seating",
      "Saving the chart changes the print order and the version each "
      + "seat gives, which the Print job is built from.");
    if (!go) return;
  }

  const room = only === undefined ? seatingRoom : roomWith(only);
  try {
    const out = await api("/api/seating/save", { room: room });
    const keep = seatingRoom;
    seatingState = out;
    seatingRoom = JSON.parse(JSON.stringify(out.room));
    // Anything not saved stays edited, or saving one room would throw
    // away the work in progress on the other.
    if (only !== undefined)
      (keep.sections || []).forEach((s, i) => {
        if (i !== only) seatingRoom.sections[i] = s;
      });
    renderSeating();
    toast(out.note);
  } catch (err) { toast(err.message, true); }
}

function discardSection(at) {
  if (!seatingState) return;
  seatingRoom.sections[at] =
    JSON.parse(JSON.stringify(seatingState.room.sections[at]));
  selected = null;
  selectedChair = null;
  renderSeating();
}

function drawSaveMenu() {
  /* What to save, as a short list rather than a row of buttons. Two
     rooms is two of everything; six would be twelve.

     Built on every render and shown by a class, like the furniture
     drawer, rather than created on demand and destroyed. Created on
     demand it could not animate -- there was nothing to transition
     from -- and pressing the floppy again just built a second one on
     top of the first, which is why it could only be closed by
     clicking elsewhere. */
  const pop = document.getElementById("seat-savemenu");
  pop.textContent = "";
  const sections = (seatingRoom && seatingRoom.sections) || [];
  const dirty = dirtySections();
  const wanted = dirty.length > 0 && !projecting() && !upnext;
  pop.hidden = !wanted;
  if (!wanted) { saveOpen = false; return; }
  const here = Math.min(seatingSection, sections.length - 1);
  const name = i => (sections[i] || {}).name || `section ${i + 1}`;

  const item = (label, why, go, off) => {
    const b = el("button", "deskopt act", null);
    b.type = "button";
    b.title = why;
    b.appendChild(svgIcon(ICON[off]));
    b.appendChild(el("span", "actname", label));
    b.disabled = Boolean(go === null);
    if (go) b.onclick = () => { saveOpen = false; go(); };
    pop.appendChild(b);
    return b;
  };

  item("Save " + name(here),
       "The other rooms keep what is on disk.",
       sectionDirty(here) ? () => saveSeating(here) : null, "save");
  if (sections.length > 1)
    item(dirty.length > 1 ? `Save all ${dirty.length} rooms` : "Save all",
         "Every room that has changed.",
         dirty.length ? () => saveSeating() : null, "saveall");
  /* "Revert", not "Discard".
     "Discard 820" reads as getting rid of the section -- the object
     named is the thing discarded. Reverting a thing is returning it
     to an earlier state, so the same two words now say what happens
     without having to add "changes" to say what does not. */
  item("Revert " + name(here),
       "Back to what is on disk.",
       sectionDirty(here) ? () => discardSection(here) : null, "revert");
  if (sections.length > 1 && dirty.length > 1)
    item("Revert all", "Every room back to what is on disk.",
         () => discardRoom(), "revertall");

}

function sizeSeating() {
  /* The app fills what is left of the window. Measured rather than a
     constant: a flat allowance is right at one window width and wrong
     by two hundred pixels at another, where the host's nav wraps. */
  const view = document.getElementById("view-seating");
  if (view.hidden) return;
  if (fullscreen()) { view.style.height = "100vh"; }
  else {
    view.style.height = "";
    const top = view.getBoundingClientRect().top + window.scrollY;
    // The gap under the room is the page's padding, set in seating.css:
    // one number, so the page ends at the window's edge.
    const floor = parseFloat(getComputedStyle(view.parentElement).paddingBottom) || 0;
    view.style.height = Math.max(260, window.innerHeight - top - floor) + "px";
  }
  layoutRail();
}

// --------------------------------------------------------------- wiring --

/* Its own, rather than lines inside the host's `boot`. The host calls
   `loadSeating` when the tab opens and otherwise knows nothing about
   what is in here. */
function wireSeating() {
  watchPalette();
  document.getElementById("seat-in").onclick = () => zoomBy(1);
  document.getElementById("seat-out").onclick = () => zoomBy(-1);
  document.getElementById("seat-out").appendChild(svgIcon(ICON.minus));
  document.getElementById("seat-in").appendChild(svgIcon(ICON.plus));

  /* The wheel zooms, up for in. Continuous rather than in the
     buttons' steps, because a wheel reports how far it was turned
     and throwing that away makes a trackpad feel like a ratchet.

     `passive: false`, or the browser scrolls the page underneath and
     the preventDefault is ignored. */
  seatingPaper().addEventListener("wheel", e => {
    if (!seatingRoom || showing() || numbering) return;
    e.preventDefault();
    zoomTo(zoomNow() * Math.exp(-e.deltaY * 0.0016),
           [e.clientX, e.clientY]);
  }, { passive: false });
  document.getElementById("seat-zoom").onclick = () => {
    refit();
    const section = currentSection();
    if (section) applyZoom(section);
  };
  document.getElementById("seat-upnext").onclick = () => {
    // Turning it off keeps every walk. Coming back to it mid-lesson
    // and finding the class half-called again is not a fresh start,
    // it is lost work.
    upnext = !upnext;
    document.body.classList.toggle("upnexting", upnext);
    paletteOpen = false;
    selected = null;
    picked = null;
    selectedChair = null;
    paintChrome();
    renderSeating();
  };
  document.getElementById("seat-project").onclick =
    () => setProjecting(!projecting());
  document.getElementById("seat-full").onclick = toggleFullscreen;
  for (const [id, get, set] of [
    ["seat-versions",
     () => (seatingMode === "printing" ? showVersions : showSlots),
     v => { if (seatingMode === "printing") showVersions = v;
            else showSlots = v; }],
    ["seat-labels", () => showLabels, v => { showLabels = v; }],
  ]) document.getElementById(id).onclick = () => {
    set(!get());
    paintChrome();
    renderSeating();
  };
  paintChrome();                   // draws every icon for the first time
  const saveBtn = document.getElementById("seat-save");
  saveBtn.appendChild(svgIcon(ICON.save));
  saveBtn.onclick = e => {
    e.stopPropagation();
    saveOpen = !saveOpen;
    paletteOpen = false;         // one open at a time
    showOpen();
  };
  /* Pressing the paper, rather than a thing on it, either pans the
     room or -- if the pointer never travels -- clears the selection.
     `panPaper` decides which on release. */
  /* What a press on bare paper means, in the order the meanings win.

     Drawing a route is a mode you asked for and takes everything.
     Two fingers, the space bar and the middle button all mean "move
     the view" -- the first for touch, the others for a pointer.
     Anything else draws a band, in the modes that have one, and
     falls back to panning in the modes that do not. */
  /* Panning is claimed in the **capture** phase, before anything on
     the canvas can see the press at all.

     Moving the test to the top of the bubble handler was not enough.
     A dozen things on the paper stop propagation on `pointerdown` --
     badges, grips, the spinner, the pin -- and any one of them ends
     the event before it reaches the paper, so whether the pan key
     worked depended on what happened to be under the pointer. In
     capture the paper goes first by definition, and nothing
     downstream gets a say. */
  seatingPaper().addEventListener("pointerdown", e => {
    if (e.pointerType === "touch") return;         // two fingers, below
    if (!spaceDown && e.button !== 1) return;
    if (showing() || walking) return;
    e.stopPropagation();
    panPaper(e);
  }, true);

  seatingPaper().addEventListener("pointerdown", e => {
    if (e.pointerType === "touch" && twoFinger(e)) return;
    if (walking && walkPointer(e)) return;
    /* A control drawn on the paper is not the paper.

       Without this the press starts a pan, `setPointerCapture` sends
       the pointerup to the paper instead of the button, and the
       click the browser would have synthesised is dispatched to
       their common ancestor -- so the button never fires. Named by
       role rather than by class, because the next control added here
       will not be in any list this file keeps.

       `.plusbtn` never hit it only because it lives outside
       `.paper`, which is luck rather than design. */
    if (e.target.closest("button, input, select, textarea, a")) return;
    if (e.target.closest(".shape, .seatcard, .pill, .grip, .spinner")) return;
    if (bandPaper(e)) return;
    panPaper(e);
  });
  // Touch pointers have to be forgotten even when the gesture never
  // became two-fingered, or a stale id makes the next one look like a
  // second finger.
  for (const kind of ["pointerup", "pointercancel"])
    seatingPaper().addEventListener(kind,
                                    e => { touching.delete(e.pointerId); });
  document.addEventListener("fullscreenchange", onFullscreenChange);
  document.addEventListener("keydown", presentKeys);
  /* Space held is "move the view".

     **Why this only worked some of the time**, which is worth
     writing down because the symptom was so unhelpful. A keydown's
     target is whatever has keyboard focus, and this used to bail out
     when that was a `button`. Clicking a button focuses it. The
     canvas is surrounded by buttons -- the mode rail, the corner,
     the palette, the strip, both islands -- so after touching any
     control at all, focus was parked on it and space did nothing:
     no flag, no palm, no pan. It came back only once focus happened
     to land somewhere else, which is exactly "it works a bit of the
     time". Worse, bailing out skipped the `preventDefault` too, so
     the space went on to *activate* that focused button.

     The guard was there for one real case: space typed into a rename
     box must type a space. That is the only case it should cover.
     Whether the key means "pan" is a question about the **pointer**,
     not about focus -- so it is taken when the pointer is over the
     paper, and left alone when it is not, which keeps space working
     as the button-activation key for anyone driving by keyboard. */
  document.addEventListener("keydown", e => {
    if (e.key !== " " || upnext || e.repeat) return;
    if (document.getElementById("view-seating").hidden) return;
    if (e.target instanceof Element
        && e.target.closest("input, textarea, [contenteditable]")) return;
    if (!pointerOnPaper) return;
    e.preventDefault();
    /* And take the focus off whatever control had it.

       A button fires on the space **keyup**, not the keydown. So
       after clicking something in an island, holding space to pan
       and then letting go pressed that button again -- which, with
       the projector button, meant ending a pan by going into
       presentation mode. Preventing the default on keydown is
       supposed to suppress that and cannot be relied on once the
       key has been held across other events, so the focus is simply
       moved off the control. Nothing in the canvas wants it. */
    const held = document.activeElement;
    if (held instanceof HTMLElement && held !== document.body
        && held.closest("#view-seating")) held.blur();
    spaceDown = true;
    seatingPaper().classList.add("panready");
  });
  /* Where the pointer is, which is the question above. `pointerover`
     and `pointerout` rather than `enter`/`leave`, because the canvas
     is full of children and the enter pair does not fire reliably
     when one of them captures the pointer mid-gesture. */
  seatingPaper().addEventListener("pointerover", () => {
    pointerOnPaper = true;
  });
  seatingPaper().addEventListener("pointerout", e => {
    if (!seatingPaper().contains(e.relatedTarget)) pointerOnPaper = false;
  });
  /* Let go of it on anything that could mean the key was released
     while this window was not listening. A stuck pan key leaves the
     canvas unable to select anything, with no visible cause and no
     way back -- which is a far worse failure than missing a keyup. */
  const letGo = () => {
    if (!spaceDown) return;
    spaceDown = false;
    seatingPaper().classList.remove("panready");
  };
  document.addEventListener("keyup", e => {
    if (e.key !== " ") return;
    // Belt as well as braces: if anything did regain focus during
    // the pan, this keyup is ours and is not an activation.
    if (spaceDown) e.preventDefault();
    letGo();
  });
  document.addEventListener("visibilitychange", letGo);
  /* A keydown of some other *printable* key while space is
     supposedly held means the keyup for space went somewhere this
     window never saw. Modifiers are excluded: holding shift or ctrl
     during a pan is an ordinary thing to do, and treating it as
     evidence that space was released would drop the pan mid-drag. */
  document.addEventListener("keydown", e => {
    if (!spaceDown || e.repeat) return;
    if (e.key === " " || e.key.length !== 1) return;
    letGo();
  });
  window.addEventListener("blur", () => {
    spaceDown = false;
    seatingPaper().classList.remove("panready");
  });
  window.addEventListener("resize", () => {
    if (!seatingRoom || document.getElementById("view-seating").hidden) return;
    sizeSeating();
    const section = currentSection();
    if (section) applyZoom(section);
  });
}

wireSeating();
