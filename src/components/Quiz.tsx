import { useState, useMemo, useRef, useEffect } from 'react';
import {
  Check,
  X,
  ArrowLeft,
  Star,
  Trophy,
  Volume2,
  Turtle,
  Mic,
  MicOff,
  Sparkles,
} from 'lucide-react';
import type { Word } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { speakWord, playSuccessSound, playErrorSound } from '@/lib/speech';
import { celebrate } from '@/lib/confetti';

type QuizProps = {
  words: Word[];
  profileId: string;
  profileStars: number;
  onBack: () => void;
  onStarsUpdated: () => void;
};

type QuizState = 'playing' | 'finished';

// Normaliza texto para comparação flexível do reconhecimento de voz
function normalizeText(str: string): string {
  return str
    .toLowerCase()
    .replace(/[.,!?;:'"’\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Extrai frase, fonética e tradução do objeto Word com fallback seguro
function getWordPhraseData(word: Word) {
  const en =
    word.example_phrase && word.example_phrase.trim().length > 0
      ? word.example_phrase.trim()
      : `I like the word ${word.word_en}.`;

  const phonetic =
    word.example_phrase_phonetic && word.example_phrase_phonetic.trim().length > 0
      ? word.example_phrase_phonetic.trim()
      : '';

  const pt =
    word.example_phrase_pt && word.example_phrase_pt.trim().length > 0
      ? word.example_phrase_pt.trim()
      : `Eu gosto da palavra ${word.word_pt}.`;

  return { en, phonetic, pt };
}

export default function Quiz({
  words,
  profileId,
  profileStars,
  onBack,
  onStarsUpdated,
}: QuizProps) {
  const [questionIdx, setQuestionIdx] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [state, setState] = useState<QuizState>('playing');
  const [totalAwarded, setTotalAwarded] = useState(0);

  // Estados de áudio e reconhecimento de voz
  const [isListening, setIsListening] = useState(false);
  const [spokenText, setSpokenText] = useState('');
  const [voiceMatched, setVoiceMatched] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recognitionRef = useRef<any>(null);
  const currentStarsRef = useRef<number>(profileStars);

  useEffect(() => {
    currentStarsRef.current = profileStars;
  }, [profileStars]);

  // Limpa reconhecimento de voz ao sair ou mudar de questão
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignora erro ao parar instância já encerrada
        }
      }
    };
  }, [questionIdx]);

  // Sorteia 5 palavras aleatórias do módulo e monta 3 opções para cada
  const questions = useMemo(() => {
    const shuffled = [...words].sort(() => Math.random() - 0.5);
    const quizWords = shuffled.slice(0, Math.min(5, shuffled.length));

    return quizWords.map((correctWord) => {
      const wrongOptions = words
        .filter((w) => w.id !== correctWord.id)
        .sort(() => Math.random() - 0.5)
        .slice(0, 2)
        .map((w) => w.word_en);
      const options = [...wrongOptions, correctWord.word_en].sort(
        () => Math.random() - 0.5
      );
      return { correctWord, options };
    });
  }, [words]);

  if (questions.length === 0) {
    return (
      <div className="text-center py-20">
        <p className="text-gray-400">Sem perguntas disponíveis.</p>
        <button onClick={onBack} className="mt-4 text-blue-500 font-bold">
          Voltar
        </button>
      </div>
    );
  }

  const currentQ = questions[questionIdx];
  const isLast = questionIdx === questions.length - 1;
  const phraseData = getWordPhraseData(currentQ.correctWord);

  async function addStars(points: number) {
    setTotalAwarded((t) => t + points);
    const updatedStars = currentStarsRef.current + points;
    currentStarsRef.current = updatedStars;
    await supabase
      .from('profiles')
      .update({ stars: updatedStars })
      .eq('id', profileId);
    onStarsUpdated();
  }

  function speakPhrase(text: string, rate = 1) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      speakWord(text);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = rate;
    utterance.pitch = 1.05;
    window.speechSynthesis.speak(utterance);
  }

  function startVoicePractice() {
    setVoiceError(null);
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setVoiceError(
        'Seu navegador não suporta microfone. Use o Google Chrome ou Edge.'
      );
      return;
    }

    if (isListening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 3;
    recognitionRef.current = recognition;

    recognition.onstart = () => {
      setIsListening(true);
      setSpokenText('');
    };

    recognition.onresult = (event: any) => {
      let transcript = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      setSpokenText(transcript);

      const targetWords = normalizeText(phraseData.en).split(' ').filter(Boolean);
      const spokenWords = normalizeText(transcript).split(' ').filter(Boolean);

      const matchedCount = targetWords.filter((tw) =>
        spokenWords.some(
          (sw) =>
            sw === tw ||
            (tw === 'lets' && (sw === 'let' || sw === 'us')) ||
            (sw.length > 3 && tw.startsWith(sw.slice(0, 4)))
        )
      ).length;

      const ratio = targetWords.length > 0 ? matchedCount / targetWords.length : 0;

      if (ratio >= 0.7 && !voiceMatched) {
        setVoiceMatched(true);
        playSuccessSound();
        celebrate();
        addStars(5);
        try {
          recognition.stop();
        } catch {
          // ignore
        }
      }
    };

    recognition.onerror = (event: any) => {
      setIsListening(false);
      if (event.error === 'not-allowed') {
        setVoiceError('Permita o acesso ao microfone no navegador para falar.');
      } else if (event.error !== 'aborted') {
        setVoiceError('Não ouvi direito. Toque no microfone e tente de novo!');
      }
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognition.start();
  }

  function handleAnswer(answer: string) {
    if (selectedAnswer !== null) return;
    setSelectedAnswer(answer);
    const isCorrect = answer === currentQ.correctWord.word_en;

    if (isCorrect) {
      playSuccessSound();
      celebrate();
      setScore((s) => s + 1);
      addStars(10);
      // Fala a frase completa do dia a dia após acertar
      setTimeout(() => speakPhrase(phraseData.en, 0.95), 450);
    } else {
      playErrorSound();
      // Fala a frase correta para fixação auditiva
      setTimeout(() => speakPhrase(phraseData.en, 0.85), 600);
    }
  }

  function nextQuestion() {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (isLast) {
      setState('finished');
    } else {
      setQuestionIdx((i) => i + 1);
      setSelectedAnswer(null);
      setIsListening(false);
      setSpokenText('');
      setVoiceMatched(false);
      setVoiceError(null);
    }
  }

  // Renderiza cada palavra da frase em verde se já foi pronunciada no microfone
  const targetTokens = phraseData.en.split(' ');
  const spokenNormalizedList = normalizeText(spokenText).split(' ').filter(Boolean);

  if (state === 'finished') {
    const perfect = score === questions.length;
    return (
      <div className="max-w-2xl mx-auto px-4 py-8 text-center">
        <div className="bg-white rounded-3xl shadow-xl p-8">
          {perfect ? (
            <>
              <div className="text-7xl mb-4">🏆</div>
              <h2 className="text-3xl font-extrabold text-amber-500 mb-2">
                Perfeito!
              </h2>
            </>
          ) : (
            <>
              <div className="text-7xl mb-4">🎉</div>
              <h2 className="text-3xl font-extrabold text-gray-700 mb-2">
                Bom trabalho!
              </h2>
            </>
          )}
          <p className="text-xl text-gray-500 mb-4">
            Você acertou{' '}
            <span className="font-bold text-green-500">{score}</span> de{' '}
            <span className="font-bold">{questions.length}</span>!
          </p>
          <div className="bg-amber-50 rounded-2xl p-4 mb-6 inline-flex items-center gap-2">
            <Star className="w-6 h-6 text-amber-500 fill-current" />
            <span className="text-2xl font-extrabold text-amber-600">
              +{totalAwarded}
            </span>
            <span className="text-gray-500 font-bold">pontos</span>
          </div>
          <div>
            <button
              onClick={onBack}
              className="bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-bold px-8 py-4 rounded-2xl shadow-lg hover:scale-105 active:scale-95 transition-all"
            >
              Voltar aos Módulos
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-4">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <button
          onClick={onBack}
          className="flex items-center gap-1 text-gray-500 hover:text-gray-700 font-bold text-sm"
        >
          <ArrowLeft className="w-5 h-5" />
          Sair
        </button>
        <div className="text-center">
          <p className="font-bold text-gray-700 text-sm">Prova do Módulo</p>
        </div>
        <div className="text-sm font-bold text-gray-400">
          {questionIdx + 1} / {questions.length}
        </div>
      </div>

      {/* Progress */}
      <div className="h-2 bg-gray-200 rounded-full mb-6 overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-green-400 to-emerald-500 rounded-full transition-all duration-300"
          style={{ width: `${((questionIdx + 1) / questions.length) * 100}%` }}
        />
      </div>

      {/* Question Card */}
      <div className="bg-white rounded-3xl shadow-xl p-6 sm:p-8 text-center">
        <p className="text-gray-400 font-bold text-sm mb-2">
          Qual é esta palavra em inglês?
        </p>
        <div className="text-7xl sm:text-8xl mb-2">
          {currentQ.correctWord.emoji}
        </div>
        <p className="text-sm font-bold text-indigo-500 mb-4">
          Dica: {currentQ.correctWord.word_pt}
        </p>

        {/* Options */}
        <div className="grid gap-3 mt-4">
          {currentQ.options.map((option) => {
            const isCorrect = option === currentQ.correctWord.word_en;
            const isSelected = selectedAnswer === option;
            let style =
              'bg-gray-50 hover:bg-blue-50 text-gray-700 border-gray-200';
            if (selectedAnswer !== null) {
              if (isCorrect) {
                style = 'bg-green-100 text-green-700 border-green-400';
              } else if (isSelected) {
                style = 'bg-red-100 text-red-600 border-red-400';
              } else {
                style = 'bg-gray-50 text-gray-400 border-gray-200';
              }
            }
            return (
              <button
                key={option}
                onClick={() => handleAnswer(option)}
                disabled={selectedAnswer !== null}
                className={`relative ${style} border-2 rounded-2xl py-3.5 px-6 font-extrabold text-xl transition-all hover:scale-[1.02] active:scale-95 disabled:cursor-default`}
              >
                <span className="flex items-center justify-center gap-2">
                  {option}
                  {selectedAnswer !== null && isCorrect && (
                    <Check className="w-6 h-6 text-green-500" />
                  )}
                  {selectedAnswer !== null && isSelected && !isCorrect && (
                    <X className="w-6 h-6 text-red-500" />
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {/* Feedback + Frase do Dia a Dia + Microfone */}
        {selectedAnswer !== null && (
          <div className="mt-6 space-y-4">
            {selectedAnswer === currentQ.correctWord.word_en ? (
              <p className="text-green-600 font-extrabold text-lg">
                ✅ Correto! +10 pontos
              </p>
            ) : (
              <p className="text-red-500 font-bold text-base">
                ❌ A resposta certa é:{' '}
                <span className="text-green-600 font-extrabold">
                  {currentQ.correctWord.word_en}
                </span>{' '}
                ({currentQ.correctWord.word_pt})
              </p>
            )}

            {/* Bloco da Frase Cotidiana (igual às lições) */}
            <div className="bg-indigo-50/80 border-2 border-indigo-100 rounded-2xl p-4 text-center">
              <span className="inline-block text-xs font-extrabold uppercase tracking-wider text-indigo-500 bg-white px-3 py-1 rounded-full shadow-sm mb-2">
                Frase no Dia a Dia
              </span>

              {/* Frase em Inglês com destaque de pronúncia */}
              <p className="text-xl sm:text-2xl font-extrabold text-gray-800 leading-snug">
                {targetTokens.map((token, idx) => {
                  const cleanTok = normalizeText(token);
                  const isSpoken =
                    voiceMatched || spokenNormalizedList.includes(cleanTok);
                  return (
                    <span
                      key={idx}
                      className={`inline-block mx-1 transition-colors ${
                        isSpoken ? 'text-green-600' : 'text-gray-800'
                      }`}
                    >
                      {token}
                    </span>
                  );
                })}
              </p>

              {/* Como se pronuncia */}
              {phraseData.phonetic && (
                <p className="text-sm sm:text-base italic font-semibold text-indigo-600 mt-1">
                  Como se pronuncia: {phraseData.phonetic}
                </p>
              )}

              {/* Tradução */}
              <p className="text-sm text-gray-600 font-medium mt-1">
                {phraseData.pt}
              </p>

              {/* Botões de Áudio + Desafio de Voz */}
              <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => speakPhrase(phraseData.en, 1.0)}
                  className="inline-flex items-center gap-1.5 bg-white hover:bg-indigo-100 text-indigo-700 font-bold text-sm px-3.5 py-2 rounded-xl border border-indigo-200 shadow-sm transition-all active:scale-95"
                >
                  <Volume2 className="w-4 h-4" />
                  Ouvir Frase
                </button>

                <button
                  type="button"
                  onClick={() => speakPhrase(phraseData.en, 0.65)}
                  className="inline-flex items-center gap-1.5 bg-white hover:bg-amber-50 text-amber-700 font-bold text-sm px-3.5 py-2 rounded-xl border border-amber-200 shadow-sm transition-all active:scale-95"
                >
                  <Turtle className="w-4 h-4" />
                  Devagar
                </button>

                <button
                  type="button"
                  onClick={startVoicePractice}
                  disabled={voiceMatched}
                  className={`inline-flex items-center gap-1.5 font-bold text-sm px-4 py-2 rounded-xl shadow-sm transition-all active:scale-95 ${
                    voiceMatched
                      ? 'bg-green-500 text-white cursor-default'
                      : isListening
                      ? 'bg-red-500 text-white animate-pulse'
                      : 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white hover:opacity-95'
                  }`}
                >
                  {voiceMatched ? (
                    <>
                      <Sparkles className="w-4 h-4" />
                      Pronúncia Perfeita! (+5 ⭐)
                    </>
                  ) : isListening ? (
                    <>
                      <MicOff className="w-4 h-4" />
                      Ouvindo... Fale agora
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />
                      Falar Frase (+5 ⭐)
                    </>
                  )}
                </button>
              </div>

              {/* Retorno do que foi ouvido */}
              {spokenText && !voiceMatched && (
                <p className="text-xs text-gray-500 mt-2">
                  Você disse: <span className="italic">"{spokenText}"</span>
                </p>
              )}

              {voiceError && (
                <p className="text-xs text-red-500 font-semibold mt-2">
                  {voiceError}
                </p>
              )}
            </div>

            <button
              onClick={nextQuestion}
              className="bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-bold px-8 py-3.5 rounded-2xl shadow-lg hover:scale-105 active:scale-95 transition-all w-full sm:w-auto"
            >
              {isLast ? 'Ver Resultado' : 'Próxima Pergunta'}
            </button>
          </div>
        )}
      </div>

      {/* Score badge */}
      <div className="flex items-center justify-center gap-2 mt-4 text-amber-500 font-bold">
        <Trophy className="w-5 h-5" />
        <span>{score} acertos</span>
      </div>
    </div>
  );
}