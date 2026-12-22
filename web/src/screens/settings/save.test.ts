import { describe, expect, it } from "vitest";
import { isZone, savedWords, squareOf, words, zones } from "./save";

describe("settings helpers", () => {
  it("cuts the centred square", () => {
    expect(squareOf(640, 480)).toEqual({ x: 80, y: 0, side: 480 });
    expect(squareOf(301, 900)).toEqual({ x: 0, y: 299, side: 301 });
  });
  it("says whether a form is saved", () => expect([savedWords(false, false), savedWords(true, false), savedWords(true, true)]).toEqual(["All saved", "Not saved yet", "Saving"]));
  it("reads word lists", () => expect(words(" synergy, leverage\n\nsynergy\n game changer ")).toEqual(["synergy", "leverage", "game changer"]));
  it("offers time zones, UTC and today's city names included", () => expect(zones()).toEqual(expect.arrayContaining(["UTC", "Europe/Berlin", "Asia/Kolkata"])));
  it("accepts either name of a city and nothing made up", () => {
    for (const z of ["UTC", "Asia/Kolkata", "Asia/Calcutta", "America/Argentina/Buenos_Aires"]) expect(isZone(z), z).toBe(true);
    for (const z of ["", "Mars/Base", "+05:30", "europe/berlin", "Berlin"]) expect(isZone(z), z).toBe(false);
  });
});
