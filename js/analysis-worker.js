// Roda a análise fora da tela, para o app não travar em músicas longas.
import { analyze } from './analysis.js';

self.onmessage = ({ data: { samples, sampleRate, options } }) => {
  const result = analyze(samples, sampleRate, options, (progress) => self.postMessage({ progress }));
  self.postMessage({ result });
};
