import { expect } from "@std/expect";
import { describe, it as test } from "@std/testing/bdd";
import {
    currentSemester,
    estimate,
    type MealPlan,
    type Semester,
} from "../src/utils/mealPlanCalculator.ts";

const green: MealPlan = { id: "green", name: "Green Plan", blocks: 292, flex: 280 };
const fall: Semester = { name: "Fall 2026", start: "2026-08-23", end: "2026-12-14" };

describe("estimate", () => {
    test("General test, full balance first day", () => {
        const r = estimate(green, 292, 280, fall, new Date("2026-08-23T12:00:00-04:00"));
        expect(r.daysLeft).toBe(114);
        expect(r.totalDays).toBe(114);
        expect(r.blocksDiff).toBeCloseTo(0);
        expect(r.flexDiff).toBeCloseTo(0);
    });

    test("Last day of sem, 3 blocks 10 flex left", () => {
        const r = estimate(green, 3, 10, fall, new Date("2026-12-14T12:00:00-05:00"));
        expect(r.daysLeft).toBe(1);
        expect(r.blocksPerDay).toBe(3);
        expect(r.flexPerDay).toBe(10);
    });

    test("More blocks left than expected (based on pace of plan)", () => {
        const r = estimate(green, 292, 280, fall, new Date("2026-10-15T12:00:00-04:00"));
        expect(r.blocksDiff).toBeGreaterThan(0);
        expect(r.flexDiff).toBeGreaterThan(0);
    });

    test("fewer blocks left than expected(based on pace of plan)", () => {
        const r = estimate(green, 10, 5, fall, new Date("2026-10-15T12:00:00-04:00"));
        expect(r.blocksDiff).toBeLessThan(0);
        expect(r.flexDiff).toBeLessThan(0);
    });

    test("Statistically can't finish plan", () => {
        const r = estimate(green, 10, 0, fall, new Date("2026-12-14T12:00:00-05:00"));
        expect(r.overDailyCap).toBe(true);
    });

    test("Edge case, 1 day left 4 blocks left", () => {
        const r = estimate(green, 4, 0, fall, new Date("2026-12-14T12:00:00-05:00"));
        expect(r.overDailyCap).toBe(false);
    });
});
//Tests whether we are getting the data correct
describe("currentSemester", () => {
    test("finds the semester during classes", () => {
        expect(currentSemester(new Date("2026-10-15T12:00:00-04:00"))?.name).toBe("Fall 2026");
    });

    test("returns undefined during winter break", () => {
        expect(currentSemester(new Date("2026-12-20T12:00:00-05:00"))).toBeUndefined();
    });

    test("uses Pittsburgh time, not UTC", () => {
        expect(currentSemester(new Date("2026-12-14T23:00:00-05:00"))?.name).toBe("Fall 2026");
    });
});
