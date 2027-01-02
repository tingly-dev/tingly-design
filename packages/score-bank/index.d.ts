export interface BankFile {
  /** absolute path of the file */
  path: string;
  /** size in bytes */
  bytes: number;
  /** SHA-256, hex */
  sha256: string;
}
/** `bank` is score-bank.sf3, `piano` the piano pack score-piano.sf3. */
export declare const files: { bank: BankFile; piano: BankFile };
/** The folder holding both files. */
export declare const dir: string;
