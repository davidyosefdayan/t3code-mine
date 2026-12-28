// Personal build: the Siri voices on this Mac, as one more model in upstream's local
// read aloud, so one reader, player and settings page serve every voice.
import {
  SpeechSynthesisError,
  type SpeechSynthesisCatalog,
  type SpeechSynthesisRequest,
} from "@t3tools/contracts/readAloud";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { SpeechSynthesisPart } from "./CloudSpeech.ts";
import { listSiriVoices, speakWithSiri } from "./siriTts.ts";
import { speechSentenceSpans, streamingMp3Encoder } from "./synthesisAudio.ts";

export const SIRI_MODEL_ID = "siri";
const SIRI_RATE = 24_000;
// Listing runs the siri-tts command, and the catalog is read often while a model downloads.
const LIST_TTL_MS = 5 * 60_000;

const ACCENTS: Record<string, string> = {
  "en-GB": "British",
  "en-US": "American",
  "en-AU": "Australian",
  "en-IE": "Irish",
  "en-IN": "Indian",
  "en-ZA": "South African",
};

let listed: { readonly at: number; readonly voices: ReturnType<typeof listSiriVoices> } | null =
  null;
const siriVoices = () => {
  const now = performance.now();
  if (!listed || now - listed.at > LIST_TTL_MS) listed = { at: now, voices: listSiriVoices() };
  return listed.voices;
};

type CatalogModel = SpeechSynthesisCatalog["models"][number];

/** The Siri model, when siri-tts is installed and has English voices. */
export const siriCatalogModels = Effect.promise(siriVoices).pipe(
  Effect.map((result): CatalogModel[] => {
    if (!result.supported || result.voices.length === 0) return [];
    return [
      {
        id: SIRI_MODEL_ID,
        name: "Siri",
        description: "The Siri voices installed on this Mac. Nothing to download.",
        voices: result.voices.map((voice) => voice.id),
        voiceNames: Object.fromEntries(
          result.voices.map((voice) => {
            const accent = ACCENTS[voice.language];
            return [voice.id, accent ? `${voice.name} (${accent})` : voice.name];
          }),
        ),
        languages: ["en"],
        install: { state: "installed", size: 0 },
        speedAppliedByProvider: false,
      },
    ];
  }),
);

// Each siri-tts call takes about 1.5 s before it speaks, then renders about five times faster
// than speech plays. One sentence per call fell behind playback above 1x. Batches start small,
// so reading starts quickly, and grow so each renders while the one before it plays.
const CHUNK_CHARS = [180, 280, 420] as const;

/** Sentence spans of `text` grouped into the stretches one siri-tts call speaks. */
export function siriChunks(text: string): ReadonlyArray<{ start: number; end: number }> {
  const chunks: Array<{ start: number; end: number }> = [];
  for (const span of speechSentenceSpans(text)) {
    const last = chunks.at(-1);
    const limit = CHUNK_CHARS[Math.min(chunks.length - 1, CHUNK_CHARS.length - 1)] ?? 0;
    if (last && span.end - last.start <= limit) last.end = span.end;
    else chunks.push({ start: span.start, end: span.end });
  }
  return chunks;
}

/** Siri speaking the text a few sentences at a time, as MP3 plus the PCM upstream times words from. */
export function siriStream(
  request: SpeechSynthesisRequest,
): Stream.Stream<SpeechSynthesisPart, SpeechSynthesisError> {
  const fail = (cause: unknown) =>
    new SpeechSynthesisError({ provider: "local", reason: "unavailable", cause });
  return Stream.unwrap(
    Effect.gen(function* () {
      const voices = yield* Effect.promise(siriVoices);
      const voice = voices.voices.find((entry) => entry.id === request.voice) ?? voices.voices[0];
      if (!voice) return Stream.fail(fail(new Error(voices.reason ?? "No Siri voices.")));
      const encoder = yield* Effect.tryPromise({
        try: () => streamingMp3Encoder(SIRI_RATE, 1),
        catch: fail,
      });
      let startSeconds = 0;
      const sentences = Stream.fromIterable(siriChunks(request.text)).pipe(
        Stream.mapEffect(
          (span) =>
            Effect.tryPromise({
              try: () =>
                speakWithSiri({ text: request.text.slice(span.start, span.end), voice: voice.id }),
              catch: fail,
            }).pipe(Effect.map((clip) => ({ clip, span }))),
          { concurrency: 2 },
        ),
        // The next chunk renders while this one plays, so playback never waits on Siri.
        Stream.buffer({ capacity: 1 }),
        Stream.map(({ clip, span }): SpeechSynthesisPart[] => {
          const { pcm, mp3 } = encoder.push(clip.pcm);
          const part = {
            pcm,
            rate: SIRI_RATE,
            startSeconds,
            span: { start: span.start, end: span.end },
          };
          startSeconds += pcm.length / SIRI_RATE;
          return [mp3, part];
        }),
        Stream.flatMap(Stream.fromIterable),
      );
      return Stream.concat(
        sentences,
        Stream.fromEffect(Effect.sync((): SpeechSynthesisPart => encoder.flush())),
      );
    }),
  );
}
