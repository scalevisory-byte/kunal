/**
 * READING AN AGREEMENT COPY WITH CLAUDE (v2.57.0).
 *
 * Dinesh chose AI for this (*"AI se bana do"*) because most rent agreements
 * are a scanned stamp-paper copy, and nothing on the server can read a photo.
 *
 * What it does, and the limits it keeps:
 *
 *   - The copy goes to Anthropic's API to be read, once, and is NOT kept on
 *     this server by reading it - the office attaches it to the record, if it
 *     wants it kept, when the record is saved. Anthropic does not train on
 *     API traffic.
 *   - It answers in a fixed JSON shape (structured outputs) that the rules in
 *     shared/agreementReader.js then clean: a date that is not a date, or a
 *     rent of "as agreed", is dropped and named, never stored.
 *   - It saves nothing. The screen fills empty boxes and marks each one.
 *   - It needs ANTHROPIC_API_KEY in backend/.env. Without it the route says so
 *     in a sentence; the rest of the app is untouched.
 *
 * The SDK is imported LAZILY. An update has never run npm on the server, so
 * if the package did not arrive, only this one feature says it is missing -
 * a top-level import would have stopped the whole HRMS from starting.
 */
import { cleanReading, MAX_READ_BYTES, READ_TYPES, readPrompt, readSchema } from '../../shared/agreementReader.js';

/** Which model reads the copy. Overridable, for an office that wants to. */
export const READER_MODEL = process.env.AGREEMENT_MODEL || 'claude-opus-5-5';

let sdk = null;
async function client() {
  if (!sdk) {
    try {
      sdk = (await import('@anthropic-ai/sdk')).default;
    } catch {
      const err = new Error('the AI reader is not installed on this server - run the latest update again (it carries the package)');
      err.status = 503;
      throw err;
    }
  }
  return new sdk();
}

/** Is reading switched on? Asked by the screen before it offers the button. */
export function readerStatus() {
  const hasKey = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  return {
    ready: hasKey,
    model: READER_MODEL,
    why: hasKey ? '' : 'Reading a copy needs an Anthropic API key: put ANTHROPIC_API_KEY=… in backend\\.env on the server and restart the HRMS.',
  };
}

/**
 * Read one copy.
 *
 * @param {{ buffer: Buffer, mimetype: string, category: 'rent'|'insurance' }} input
 * @returns {{ fields, tenant, notes, dropped, model }}
 */
export async function readAgreement({ buffer, mimetype, category }) {
  const status = readerStatus();
  if (!status.ready) {
    const err = new Error(status.why);
    err.status = 503;
    throw err;
  }
  const block = READ_TYPES[mimetype];
  if (!block) throw new Error('send a PDF, or a photo (JPG or PNG) of the agreement');
  if (!buffer?.length) throw new Error('the file is empty');
  if (buffer.length > MAX_READ_BYTES) throw new Error('that file is over 20 MB - scan it at a lower resolution');
  const schema = readSchema(category);

  const anthropic = await client();
  const source = { type: 'base64', media_type: mimetype, data: buffer.toString('base64') };
  let response;
  try {
    response = await anthropic.beta.messages.create({
      model: READER_MODEL,
      max_tokens: 16000,
      // A policy decline is retried on another model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
      messages: [
        {
          role: 'user',
          content: [
            block === 'document' ? { type: 'document', source } : { type: 'image', source },
            { type: 'text', text: readPrompt(category) },
          ],
        },
      ],
    });
  } catch (err) {
    // The SDK's typed errors, said in words the office can act on.
    const s = err?.status;
    const said =
      s === 401 ? 'the Anthropic API key was refused - check ANTHROPIC_API_KEY in backend\\.env'
        : s === 429 ? 'the AI is busy - try again in a minute'
          : s === 400 ? `the AI could not take that file (${err.message})`
            : s >= 500 ? 'the AI service had a problem - try again in a minute'
              : `could not reach the AI service (${err.message})`;
    const out = new Error(said);
    out.status = s === 401 || s === 400 ? 400 : 502;
    throw out;
  }

  if (response.stop_reason === 'refusal') throw new Error('the AI declined to read this document - fill the form by hand');
  if (response.stop_reason === 'max_tokens') throw new Error('the reading was cut short - try a smaller file');
  const textBlock = (response.content || []).find((b) => b.type === 'text');
  let raw;
  try {
    raw = JSON.parse(textBlock?.text || '');
  } catch {
    throw new Error('the AI answered in a shape that could not be read - try again');
  }
  return { ...cleanReading(category, raw), model: response.model || READER_MODEL };
}
