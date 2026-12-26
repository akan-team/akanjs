export class RandomNickname {
  static readonly #adjectives = [
    "Bold",
    "Brave",
    "Bright",
    "Calm",
    "Clever",
    "Cozy",
    "Eager",
    "Gentle",
    "Happy",
    "Jolly",
    "Kind",
    "Lucky",
    "Mellow",
    "Merry",
    "Neat",
    "Proud",
    "Quiet",
    "Sunny",
    "Swift",
    "Witty",
  ] as const;
  static readonly #animals = [
    "Badger",
    "Bear",
    "Beaver",
    "Dolphin",
    "Falcon",
    "Fox",
    "Koala",
    "Lynx",
    "Otter",
    "Owl",
    "Panda",
    "Penguin",
    "Puffin",
    "Rabbit",
    "Robin",
    "Seal",
    "Swan",
    "Tiger",
    "Turtle",
    "Whale",
  ] as const;

  static of(random: () => number = Math.random) {
    return `${RandomNickname.#pick(RandomNickname.#adjectives, random)}${RandomNickname.#pick(RandomNickname.#animals, random)}`;
  }

  static #pick(words: readonly string[], random: () => number) {
    return words[Math.floor(random() * words.length)] ?? words[0] ?? "";
  }
}
