/**
 * Type declarations for pdfkit
 */
declare module 'pdfkit' {
  import { Stream } from 'stream';
  import { Writable } from 'stream';

  interface PDFDocumentOptions {
    size?: [number, number] | string;
    margins?: { top?: number; bottom?: number; left?: number; right?: number };
    layout?: 'portrait' | 'landscape';
    info?: {
      Title?: string;
      Author?: string;
      Subject?: string;
      Keywords?: string;
      Creator?: string;
      Producer?: string;
    };
  }

  interface TextOptions {
    align?: 'left' | 'center' | 'right' | 'justify';
    width?: number;
    height?: number;
    ellipsis?: boolean | string;
    lineGap?: number;
    paragraphGap?: number;
    indent?: number;
    columns?: number;
    columnGap?: number;
    lineBreak?: boolean;
    continued?: boolean;
  }

  class PDFDocument extends Writable {
    constructor(options?: PDFDocumentOptions);
    fontSize(size: number): PDFDocument;
    text(text: string, x?: number | TextOptions, y?: number, options?: TextOptions): PDFDocument;
    moveDown(count?: number): PDFDocument;
    pipe(dest: Stream): PDFDocument;
    end(): void;
  }

  export = PDFDocument;
}
