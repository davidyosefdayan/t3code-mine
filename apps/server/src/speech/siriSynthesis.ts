// Personal build: the Siri voices on this Mac, as one more model in upstream's local
// read aloud, so one reader, player and settings page serve every voice.
import {
  SpeechSynthesisError,
  type SpeechSynthesisCatalog,
  type SpeechSynthesisRequest,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { listSiriVoices, speakWithSiri } from "../readAloud/ReadAloudVoice.ts";
import type { SpeechSynthesisPart } from "./CloudSpeech.ts";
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

/** Each sentence spoken by Siri, as MP3 plus the PCM upstream times its words from. */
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
      const sentences = Stream.fromIterable(speechSentenceSpans(request.text)).pipe(
        Stream.mapEffect((span) =>
          Effect.tryPromise({
            try: () => speakWithSiri({ text: span.text, voice: voice.id }),
            catch: fail,
          }).pipe(
            Effect.map((clip): SpeechSynthesisPart[] => {
              const { pcm, mp3 } = encoder.push(Buffer.from(clip.pcm, "base64"));
              const part = {
                pcm,
                rate: SIRI_RATE,
                startSeconds,
                span: { start: span.start, end: span.end },
              };
              startSeconds += pcm.length / SIRI_RATE;
              return [mp3, part];
            }),
          ),
        ),
        Stream.flatMap(Stream.fromIterable),
      );
      return Stream.concat(
        sentences,
        Stream.fromEffect(Effect.sync((): SpeechSynthesisPart => encoder.flush())),
      );
    }),
  );
}
