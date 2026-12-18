// Lekhira Writes: story-structure templates for a new book. A template only sets up the
// chapter list: each chapter gets a working title and, as its synopsis, a short note on what
// that part of the story usually does. The pages stay blank, and every title and note can be
// changed or deleted like any other.
'use strict';

const TEMPLATES = [
  {
    id: 'blank', name: 'Blank book', kind: 'Any', blurb: 'One empty chapter. Build the shape as you go.',
    chapters: [['Chapter One', '']],
  },
  {
    id: 'three-act', name: 'Three acts', kind: 'Fiction', blurb: 'Setup, confrontation, resolution: the shape most novels and films share.',
    chapters: [
      ['Ordinary world', 'Act one. Show the main character’s everyday life, what they want and what they lack.'],
      ['The spark', 'Something happens that the character can’t ignore. The story starts here.'],
      ['Crossing over', 'The character commits. There is no easy way back to how things were.'],
      ['New ground', 'Act two begins. New places, people and rules; early wins and first stumbles.'],
      ['The midpoint', 'A turn halfway through: a victory that costs something, or a truth that changes the goal.'],
      ['Closing in', 'Opposition grows stronger and more personal. Plans start to fail.'],
      ['The low point', 'Everything seems lost. The character must face what they’ve been avoiding.'],
      ['The climax', 'Act three. The final confrontation, won or lost by who the character has become.'],
      ['After', 'Show the new normal and what the journey changed.'],
    ],
  },
  {
    id: 'hero-journey', name: 'The hero’s journey', kind: 'Fiction', blurb: 'Twelve stages of leaving home, being tested and coming back changed.',
    chapters: [
      ['The ordinary world', 'Who the hero is before anything happens, and what’s missing.'],
      ['The call', 'A problem, message or loss invites the hero into adventure.'],
      ['Refusing the call', 'Fear, duty or doubt holds the hero back, for a while.'],
      ['The mentor', 'Someone or something gives the hero advice, a gift or confidence.'],
      ['The threshold', 'The hero leaves the familiar world behind.'],
      ['Tests, allies and enemies', 'The hero learns the rules of the new world and who to trust.'],
      ['The approach', 'Preparing for the biggest challenge yet.'],
      ['The ordeal', 'A life-or-death crisis. Something must die: a fear, a belief, a person.'],
      ['The reward', 'The hero survives and takes hold of what they came for.'],
      ['The road back', 'Consequences follow the hero home. The danger isn’t over.'],
      ['The resurrection', 'One last, hardest test, where the hero proves the change is real.'],
      ['Return with the elixir', 'Home again, carrying something that helps others.'],
    ],
  },
  {
    id: 'story-circle', name: 'Story circle', kind: 'Fiction', blurb: 'Eight steps around a circle: want, go, find, take, return, change.',
    chapters: [
      ['You', 'A character in a zone of comfort.'],
      ['Need', 'They want something.'],
      ['Go', 'They enter an unfamiliar situation.'],
      ['Search', 'They adapt to it.'],
      ['Find', 'They get what they wanted.'],
      ['Take', 'They pay a heavy price for it.'],
      ['Return', 'They go back to where they started.'],
      ['Change', 'They have changed.'],
    ],
  },
  {
    id: 'seven-point', name: 'Seven-point structure', kind: 'Fiction', blurb: 'Plan from both ends: where the character starts, and where they finish.',
    chapters: [
      ['Hook', 'The starting state: the opposite of where the character will end up.'],
      ['First turn', 'The event that sets the story moving.'],
      ['First pinch', 'Pressure from the antagonist forces the character to act.'],
      ['Midpoint', 'The character stops reacting and starts acting.'],
      ['Second pinch', 'Things get worse: a loss, a betrayal, a plan that fails.'],
      ['Second turn', 'The character finds the last piece they need.'],
      ['Resolution', 'The ending state: the character has completed the change.'],
    ],
  },
  {
    id: 'romance', name: 'Romance arc', kind: 'Fiction', blurb: 'Two people, what keeps them apart, and how they choose each other.',
    chapters: [
      ['Two lives', 'Each lead alone: what they want, and the wound that shapes them.'],
      ['The meet', 'The leads meet, and something sparks, whether attraction or friction.'],
      ['Forced together', 'Circumstances keep them close even if they’d rather not be.'],
      ['Falling', 'Moments of real connection. Walls begin to come down.'],
      ['Almost', 'A first kiss or confession, and the fear that comes with it.'],
      ['The break', 'The old wound wins. They pull apart, and it hurts.'],
      ['Alone again', 'Each faces what they really need, and what they’d lose.'],
      ['The grand gesture', 'One or both risk everything to choose the other.'],
      ['Together', 'A future they’ve both earned.'],
    ],
  },
  {
    id: 'mystery', name: 'Mystery', kind: 'Fiction', blurb: 'A crime, a detective, clues and red herrings, and a fair solution.',
    chapters: [
      ['The crime', 'The body, the theft or the disappearance. Set the question the book will answer.'],
      ['The detective', 'Who investigates, and why this case matters to them.'],
      ['First clues', 'The scene, the obvious suspects, the first lies.'],
      ['Deeper', 'Interviews and evidence. Plant the clue the reader will overlook.'],
      ['A false trail', 'A convincing wrong answer, or an arrest that doesn’t hold.'],
      ['The stakes rise', 'A second crime or a threat to the detective.'],
      ['The key', 'A small detail falls into place.'],
      ['The reveal', 'The solution, explained fairly from clues the reader has already seen.'],
      ['Aftermath', 'Justice, or what passes for it, and what it cost.'],
    ],
  },
  {
    id: 'memoir', name: 'Memoir', kind: 'Nonfiction', blurb: 'A true story from your life, shaped around one question.',
    chapters: [
      ['Where I begin', 'The scene that opens the story and the question it raises.'],
      ['Before', 'Who you were, and the world you came from.'],
      ['The turn', 'The event or choice that set everything moving.'],
      ['In the middle of it', 'The hardest stretch, told in scenes, not summary.'],
      ['What I didn’t see', 'The moment you understood something differently.'],
      ['After', 'How you changed, and what remained the same.'],
      ['What I know now', 'Return to the opening question with the answer you earned.'],
    ],
  },
  {
    id: 'nonfiction', name: 'Nonfiction / how-to', kind: 'Nonfiction', blurb: 'A promise to the reader, then the steps to keep it.',
    chapters: [
      ['Introduction', 'The reader’s problem, why it matters, and what this book promises.'],
      ['Why this happens', 'The causes most people misunderstand.'],
      ['The big idea', 'Your approach, in one clear principle.'],
      ['Step one', 'The first change, with an example and an exercise.'],
      ['Step two', 'Build on it, again with a real story.'],
      ['Step three', 'The step that makes the change last.'],
      ['When it goes wrong', 'Common setbacks and how to recover.'],
      ['Conclusion', 'What life looks like now, and the first thing to do tomorrow.'],
    ],
  },
  {
    id: 'proposal', name: 'Book proposal', kind: 'Nonfiction', blurb: 'The sections agents and publishers usually ask for.',
    chapters: [
      ['Overview', 'The book in a page: the hook, the promise and why now.'],
      ['About the author', 'Why you are the one to write this book.'],
      ['Audience', 'Who will buy it, and where they already gather.'],
      ['Comparable titles', 'Recent books like yours, and how yours is different.'],
      ['Marketing', 'How you’ll help readers find the book.'],
      ['Chapter outline', 'A paragraph on each chapter.'],
      ['Sample chapter', 'Your strongest chapter, finished.'],
    ],
  },
  {
    id: 'short-stories', name: 'Story collection', kind: 'Any', blurb: 'A home for short stories or essays, one per chapter.',
    chapters: [
      ['Story one', 'A short story or essay. Rename it when it has a title.'],
      ['Story two', ''],
      ['Story three', ''],
    ],
  },
];

const BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));

function list() {
  return TEMPLATES.map((t) => ({ id: t.id, name: t.name, kind: t.kind, blurb: t.blurb, chapters: t.chapters.map(([title]) => title) }));
}

function get(id) { return BY_ID.get(id) || BY_ID.get('blank'); }

module.exports = { list, get };
