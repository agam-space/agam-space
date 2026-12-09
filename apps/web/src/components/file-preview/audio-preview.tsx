'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Music, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { formatBytes } from '@agam-space/client';

type Props = {
  src: string;
  name: string;
  size: number;
  format: string;
  onError: () => void;
};

const PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75];

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function AudioPreview({ src, name, size, format, onError }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rateIndex, setRateIndex] = useState(0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
    audio.playbackRate = PLAYBACK_RATES[rateIndex];
  }, [volume, muted, rateIndex]);

  const togglePlayback = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        onError();
      }
    } else {
      audio.pause();
    }
  };

  const seek = (value: number[]) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(duration)) return;
    audio.currentTime = value[0];
    setCurrent(value[0]);
  };

  const changeVolume = (value: number[]) => {
    setVolume(value[0]);
    setMuted(value[0] === 0);
  };

  const syncDuration = () => {
    const value = audioRef.current?.duration;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      setDuration(value);
    }
  };

  return (
    <div className='w-full max-w-md px-4'>
      <audio
        ref={audioRef}
        src={src}
        preload='metadata'
        className='hidden'
        onLoadedMetadata={syncDuration}
        onDurationChange={syncDuration}
        onTimeUpdate={() => {
          setCurrent(audioRef.current?.currentTime ?? 0);
          if (!duration) syncDuration();
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
          if (audioRef.current) audioRef.current.currentTime = 0;
        }}
        onWaiting={() => setBuffering(true)}
        onCanPlay={() => setBuffering(false)}
        onError={onError}
      />
      <div className='rounded-xl border border-border bg-card p-5 shadow-sm'>
        <div className='flex items-center gap-3'>
          <div className='flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted'>
            <Music className='h-5 w-5 text-muted-foreground' strokeWidth={1.5} />
          </div>
          <div className='min-w-0'>
            <p className='truncate text-sm font-medium' title={name}>
              {name}
            </p>
            <p className='text-xs text-muted-foreground'>
              {format} · {formatBytes(size)}
            </p>
          </div>
        </div>

        <div className='mt-5 flex items-center gap-3'>
          <Button
            type='button'
            size='icon'
            className='h-10 w-10 shrink-0 rounded-full'
            onClick={togglePlayback}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {buffering ? (
              <Loader2 className='h-4 w-4 animate-spin' />
            ) : playing ? (
              <Pause className='h-4 w-4' />
            ) : (
              <Play className='h-4 w-4 translate-x-px' />
            )}
          </Button>
          <div className='min-w-0 flex-1'>
            <Slider
              value={[Math.min(current, duration || 0)]}
              max={duration || 1}
              step={0.1}
              onValueChange={seek}
              disabled={!duration}
              aria-label='Seek'
            />
            <div className='mt-1 flex justify-between text-[11px] tabular-nums text-muted-foreground'>
              <span>{formatTime(current)}</span>
              <span>{duration > 0 ? formatTime(duration) : '--:--'}</span>
            </div>
          </div>
        </div>

        <div className='mt-4 flex items-center justify-between gap-3'>
          <div className='flex min-w-0 flex-1 items-center gap-2'>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              onClick={() => setMuted(value => !value)}
              aria-label={muted ? 'Unmute' : 'Mute'}
            >
              {muted || volume === 0 ? (
                <VolumeX className='h-4 w-4' />
              ) : (
                <Volume2 className='h-4 w-4' />
              )}
            </Button>
            <Slider
              value={[muted ? 0 : volume]}
              max={1}
              step={0.01}
              onValueChange={changeVolume}
              aria-label='Volume'
              className='w-24'
            />
          </div>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={() => setRateIndex(index => (index + 1) % PLAYBACK_RATES.length)}
            aria-label='Playback speed'
            className='tabular-nums'
          >
            {PLAYBACK_RATES[rateIndex]}x
          </Button>
        </div>
      </div>
    </div>
  );
}
