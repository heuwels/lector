// Generates e2e/fixtures/youtube-transcript.json — the fixtures the Hono API's
// LECTOR_YOUTUBE_FIXTURE seam serves instead of live YouTube (#334), so the
// transcript-import e2e never depends on the network. Shape:
//   { players:     { "<videoId>": <InnerTube player response> },
//     transcripts: { "<url-substring>": "<json3 body string>" } }
//
// Regenerate with: node e2e/fixtures/build-youtube-fixture.mjs
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const here = dirname(fileURLToPath(import.meta.url));

const captionedPlayer = {
  videoDetails: { title: 'Klein Rooikappie', author: 'Storiekanaal' },
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: [
        {
          baseUrl: 'https://www.youtube.com/api/timedtext?v=vid00000010&lang=af',
          name: { simpleText: 'Afrikaans' },
          languageCode: 'af',
        },
        {
          baseUrl: 'https://www.youtube.com/api/timedtext?v=vid00000010&lang=af&kind=asr',
          name: { simpleText: 'Afrikaans' },
          languageCode: 'af',
          kind: 'asr',
        },
      ],
    },
  },
};

const transcript = {
  events: [
    {
      tStartMs: 0,
      dDurationMs: 3000,
      segs: [{ utf8: 'Eendag was daar ' }, { utf8: 'n dogtertjie' }],
    },
    { tStartMs: 3000, dDurationMs: 4000, segs: [{ utf8: 'met die rooi kappie' }] },
    { tStartMs: 7000, dDurationMs: 3000, segs: [{ utf8: 'Sy loop deur die woud' }] },
  ],
};

const noCaptionsPlayer = { videoDetails: { title: 'Geen onderskrifte', author: 'Kanaal' } };

// Twenty cues, so the transcript is taller than the scroll pane and a manual
// scroll has somewhere to go while playback is stopped.
const longCues = [
  'Eendag was daar n dogtertjie',
  'met die rooi kappie',
  'Sy loop deur die woud',
  'en praat met die wolf',
  'Die wolf groet haar vriendelik',
  'en vra waar sy heen gaan',
  'Sy antwoord dat sy vir ouma kos bring',
  'Die wolf hardloop vooruit',
  'en klop aan die deur',
  'Ouma maak die deur oop',
  'Die wolf spring binne',
  'en wag vir die meisie',
  'Sy stap alleen verder',
  'die pad is lank en stil',
  'Die son sak agter die berge',
  'en die woud word donker',
  'Sy hoor iets in die bos',
  'maar sy hou aan loop',
  'Ouma se huis is naby',
  'en die lig brand helder',
];

const longPlayer = {
  videoDetails: { title: 'Lang storie', author: 'Storiekanaal' },
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: [
        {
          baseUrl: 'https://www.youtube.com/api/timedtext?v=vid00000013&lang=af',
          name: { simpleText: 'Afrikaans' },
          languageCode: 'af',
        },
      ],
    },
  },
};

const longTranscript = {
  events: longCues.map((text, index) => ({
    tStartMs: index * 3000,
    dDurationMs: 3000,
    segs: [{ utf8: text }],
  })),
};

// Captions that begin after zero, so a seek back to the start lands in no cue.
const lateCaptionsPlayer = {
  videoDetails: { title: 'Laat begin', author: 'Kanaal' },
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: [
        {
          baseUrl: 'https://www.youtube.com/api/timedtext?v=vid00000012&lang=af',
          name: { simpleText: 'Afrikaans' },
          languageCode: 'af',
        },
      ],
    },
  },
};

const lateTranscript = {
  events: [
    { tStartMs: 5000, dDurationMs: 3000, segs: [{ utf8: 'Eers later begin' }] },
    { tStartMs: 9000, dDurationMs: 3000, segs: [{ utf8: 'die storie hier' }] },
  ],
};

const fixtures = {
  players: {
    vid00000010: captionedPlayer,
    vid00000011: noCaptionsPlayer,
    vid00000012: lateCaptionsPlayer,
    vid00000013: longPlayer,
  },
  transcripts: {
    // Matched by url.includes against the json3 caption URL, which carries the id.
    'v=vid00000010': JSON.stringify(transcript),
    'v=vid00000012': JSON.stringify(lateTranscript),
    'v=vid00000013': JSON.stringify(longTranscript),
  },
};

writeFileSync(join(here, 'youtube-transcript.json'), JSON.stringify(fixtures, null, 2) + '\n');
console.log('Wrote youtube-transcript.json');
