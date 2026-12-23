import type { jsPDF } from "jspdf";

export interface ShapedTextOptions {
  /** Wrap at spaces to this width, in document units. */
  maxWidth?: number;
  /** What x means, as in doc.text. Default "left". */
  align?: "left" | "center" | "right";
  /** Degrees, counter-clockwise around x, y. Default 0. */
  angle?: number;
}

export function addShapedFont(doc: jsPDF, name: string, style: string, data: ArrayBuffer | ArrayBufferView): jsPDF;
export function setShapedFallbacks(doc: jsPDF, names: string[]): jsPDF;
export function getShapedTextWidth(doc: jsPDF, text: string): number;
export function splitShapedText(doc: jsPDF, text: string, maxWidth: number): string[];
export function drawShapedText(doc: jsPDF, text: string, x: number, y: number, options?: ShapedTextOptions): jsPDF;
/** Make doc.text and jsPDF's own measuring and splitting shape text in fonts added with addShapedFont. */
export function enableShapedText(doc: jsPDF): jsPDF;
export function install<T>(jsPDFClass: T): T;

declare module "jspdf" {
  /** Available after install(jsPDF). */
  interface jsPDF {
    addShapedFont(name: string, style: string, data: ArrayBuffer | ArrayBufferView): jsPDF;
    setShapedFallbacks(names: string[]): jsPDF;
    getShapedTextWidth(text: string): number;
    splitShapedText(text: string, maxWidth: number): string[];
    enableShapedText(): jsPDF;
    shapedText(text: string, x: number, y: number, options?: ShapedTextOptions): jsPDF;
  }
}
