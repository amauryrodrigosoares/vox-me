// Roda a análise fora da tela, para o app não travar em músicas longas.
import { analyze } from './analysis.js';
import { analyzeBacking } from './backing.js';

self.onmessage = ({ data: { task, samples, sampleRate, options } }) => {
  const result = task === 'backing'
    ? analyzeBacking(samples, sampleRate)
    : analyze(samples, sampleRate, options, (progress) => self.postMessage({ progress }));
  self.postMessage({ result });
};
