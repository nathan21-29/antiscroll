(() => {
  "use strict";

  // A local pool of common, short words keeps the challenge easy to read at
  // every length. Sample without replacement to avoid repeated words.
  const words = `about above across again after against along always among animal
    answer around arrive away back base beach bear become before begin below
    best bird black blue body both bread bring brown build busy call calm came
    carry case catch cause change chair child city clear close cloud cold colour
    come common could count country cover cross day deep different direct door
    down draw dream drive early earth easy edge end enough equal even every
    example face fact fair fall family fast feel few field find fine fire first
    floor follow food form free fresh friend from front full game garden give
    glass good grand grass great green ground group grow half hand happy hard
    have head heard heart help here high hill hold home hope horse house human
    idea inside island keep kind know land large last late learn leave left
    less life light line list little live long look low main make many mark
    matter mean meet mind minute moon more morning move music near need never
    next night north note nothing number often once only open other our outside
    over own page paper part pass path peace place plain plant point power press
    pretty quick quiet rain read ready real rest rich right river road rock room
    round rule run safe same school sea second seed serve shape short show side
    simple since sing sleep slow small soft some song sound south space speak
    spring stand star start stay step still stone stop story strong study summer
    sun table take talk team tell than that their them then there these thing
    think those through time today together town tree true turn under until upon
    use very voice wait walk wall warm water way well west what when where which
    white whole wind window winter wish with word work world would write year
    young`.split(/\s+/);

  function randomIndex(length) {
    // Rejection sampling avoids modulo bias for a non-power-of-two pool size.
    const limit = 2 ** 32 - (2 ** 32 % length);
    const value = new Uint32Array(1);
    do {
      crypto.getRandomValues(value);
    } while (value[0] >= limit);
    return value[0] % length;
  }

  function createChallenge({ wordCount, waitMs, now, monotonicNow }) {
    const readyAt = now + waitMs;
    if (!AntiScrollSettings.wordCounts.includes(wordCount) || !Number.isSafeInteger(now) || now < 0 ||
        !Number.isSafeInteger(waitMs) || waitMs <= 0 || !Number.isSafeInteger(readyAt) ||
        (monotonicNow !== undefined && (!Number.isFinite(monotonicNow) || monotonicNow < 0 ||
          !Number.isFinite(monotonicNow + waitMs)))) {
      throw new RangeError("Invalid typing challenge settings or clock");
    }

    const pool = words.slice();
    const selected = [];
    for (let index = 0; index < wordCount; index++) {
      const choice = randomIndex(pool.length);
      selected.push(pool[choice]);
      pool[choice] = pool[pool.length - 1];
      pool.pop();
    }

    return Object.freeze({
      id: crypto.randomUUID(),
      wordCount,
      prompt: selected.join(" "),
      readyAt,
      ...(monotonicNow === undefined ? {} : { readyMono: monotonicNow + waitMs }),
    });
  }

  function matchesText(challenge, input) {
    return typeof challenge?.prompt === "string" && challenge.prompt.length > 0 &&
      typeof input === "string" && input === challenge.prompt;
  }

  function isValidChallenge(challenge) {
    return typeof challenge?.id === "string" && challenge.id.length > 0 && challenge.id.length <= 128 &&
      Number.isSafeInteger(challenge.readyAt) && challenge.readyAt >= 0 &&
      (challenge.readyMono === undefined || (Number.isFinite(challenge.readyMono) && challenge.readyMono >= 0)) &&
      [10, 15, 25, 50, 100].includes(challenge.wordCount) &&
      typeof challenge.prompt === "string" && challenge.prompt.length <= 2000 &&
      /^[a-z]+(?: [a-z]+)*$/.test(challenge.prompt) &&
      challenge.prompt.split(" ").length === challenge.wordCount;
  }

  function isComplete(challenge, input, now, monotonicNow) {
    if (!isValidChallenge(challenge) || !Number.isSafeInteger(now)) return false;
    // Background challenges use their creating context's monotonic clock.
    // A wall-clock adjustment cannot shorten or lengthen the required wait.
    const elapsed = challenge.readyMono === undefined ? now >= challenge.readyAt :
      Number.isFinite(monotonicNow) && monotonicNow >= challenge.readyMono;
    return elapsed && matchesText(challenge, input);
  }

  globalThis.AntiScrollChallenge = Object.freeze({ createChallenge, matchesText, isValidChallenge, isComplete });
})();
