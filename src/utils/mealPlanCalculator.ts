import MealPlanData from "../data/mealPlans.json" with { type: "json" };

export type MealPlan = {
    id: string;
    name: string;
    blocks: number;
    flex: number;
};

//Use "YYYY-MM-DD" format for both start and end(end is inclusive)
export type Semester = {
    name: string;
    start: string;
    end: string;
};

const DAY = 24 * 60 * 60 * 1000;
export const MAX_BLOCKS_PER_DAY = 4;
export const MEAL_PLANS = MealPlanData.plans as MealPlan[];
export const SEMESTERS = MealPlanData.semesters as Semester[];

//toDay returns milliseconds at local midnight
const toDay = (s: string) => new Date(`${s}T00:00:00`).getTime();

//Today's date in Pittsburgh as "YYYY-MM-DD"
const today = (now = new Date()) =>
    now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });

//Whole days from a to b;
const days = (a: string, b: string) => Math.round((toDay(b) - toDay(a)) / DAY);

//Gets current semester
export function currentSemester(now = new Date()): Semester | undefined {
    const d = today(now);
    return SEMESTERS.find((s) => s.start <= d && d <= s.end);
}

//estimate takes a user's current balance and works out how they're doing compared with a steady, even pace through the semester.
export function estimate(
    plan: MealPlan,
    blocksLeft: number,
    flexLeft: number,
    sem: Semester,
    now = new Date(),
) {
    //Length semester
    const totalDays = days(sem.start, sem.end) + 1;
    //Days Left
    const daysLeft = Math.max(1, days(today(now), sem.end) + 1);
    //Fraction of semester still ahead
    const frac = Math.min(1, daysLeft / totalDays);
    //Uses values to calculate what they have if on pace
    const expectedBlocks = plan.blocks * frac;
    const expectedFlex = plan.flex * frac;
    const blocksPerDay = blocksLeft / daysLeft;

    return {
        daysLeft,
        totalDays,
        blocksPerDay,
        flexPerDay: flexLeft / daysLeft,
        expectedBlocks,
        expectedFlex,
        blocksDiff: blocksLeft - expectedBlocks,
        flexDiff: flexLeft - expectedFlex,
        overDailyCap: blocksPerDay > MAX_BLOCKS_PER_DAY,
    };
}
