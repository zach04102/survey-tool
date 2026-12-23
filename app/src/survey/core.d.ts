import type { Answers, Field, Option, Recipient, Rule, Section, Survey, Variants, Cond } from './types';

export const MONTH_NAMES: string[];
export const EMAIL_RE: RegExp;
export const INPUT_TYPES: string[];
export const RATING_VALUES: string[];
export function fieldChoices(field: Field | null | undefined): Option[];
export function ratingValue(v: unknown): string;
export function ratingLowAt(field: Field): number;
export function isLowScore(field: Field, value: unknown): boolean;
export function lowScores(survey: Survey, answers: Answers): Array<{ field: Field; value: string }>;
export interface RatingStats { count: number; low: number; average: number | null; text: string }
export function ratingStats(field: Field, values: unknown[]): RatingStats;
export function customerKey(name: unknown): string;
export function isHoldText(text: unknown): boolean;
export function holdCounts(survey: Pick<Survey, 'followHolds'> | null | undefined, onHold: unknown): boolean;
export interface OwnerRow { name: string; email: string; booking: string }
export interface OwnerInfo { name: string; ok: boolean; email: string; bookingLink: string; note: string }
export function ownerInfo(owners: OwnerRow[], name: string, domain: string): OwnerInfo;
export function usesOwnerVars(text: string): boolean;
export function ownerSkipReason(text: string, row: { ownerOk?: boolean; owner?: string; bookingLink?: string } | null): string;
export function fillUrl(url: string | undefined, survey: Survey, answers: Answers, vars?: Record<string, string>): string;
export function isInput(field: Field): boolean;
export function isListField(field: Field): boolean;
export function allFields(survey: Survey): Field[];
export function inputFields(survey: Survey): Field[];
export function findField(survey: Survey, id: string): Field | null;
export function checkCond(cond: Cond, answers: Answers): boolean;
export function checkRule(rule: Rule | undefined, answers: Answers): boolean;
export function fieldShown(survey: Survey, field: Field, answers: Answers): boolean;
export function hasValue(field: Field, v: Answers[string] | undefined): boolean;
export function yearFor(monthName: string, now?: Date): number | null;
export function formatDeadline(iso: string): string;
export function formatDate(iso: string): string;
export function daysUntil(iso: string, now?: Date): number | null;
export function todayIso(now?: Date): string;
export function optionLabel(field: Field, value: string): string;
export function displayValue(field: Field | null, v: Answers[string] | undefined): string;
export function shortLabel(field: Field): string;
export function cleanAnswers(survey: Survey, data: Answers): Answers;
export function fieldError(field: Field, answers: Answers): string;
export function validate(survey: Survey, answers: Answers): Array<[string, string]>;
export function fillTemplate(text: string, survey: Survey, answers: Answers, extra?: Record<string, string>): string;
export function pickVariant(v: Variants | string | undefined, answers: Answers): string;
export function templateVars(survey: Survey, recipient: Recipient | null): Record<string, string>;
export function summaryRows(survey: Survey, answers: Answers, recipient: Recipient | null, fieldIds?: string[]): Array<[string, string]>;
export function progressFields(section: Section): Field[];
export function slugify(text: string): string;
export interface CcPerson { name: string; email: string }
export function parseCc(text: string): { list: CcPerson[]; bad: string[] };
export function formatCc(list: CcPerson[]): string;
export function joinNames(names: string[]): string;
export function ccVars(list: CcPerson[], person?: CcPerson | null): { cc_names: string; cc_line: string; cc_name: string };
export function tidyEmail(text: string): string;

export const EMAIL_DESIGN_VERSION: number;
export function emailDesign(survey: Survey | null | undefined): { style: 'unitegps'; linkLabel: string; bookingLabel: string } | null;
export function emailRating(survey: Survey | null | undefined): Field | null;
export function scoreLink(link: string, value: string): string;
export function greetTemplate(text: string, name: string | undefined): string;
export function escapeHtml(s: unknown): string;
export function initials(name: string): string;
export function emailHtml(survey: Survey, body: string, vars: Record<string, string>, opts?: { base?: string; ownerTitle?: string; note?: string }): string;
