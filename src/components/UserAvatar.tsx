import {useEffect, useState} from 'react';
import {optimizeMediaUrl, useDataSaver} from '../utils/dataSaver.ts';

interface UserAvatarProps {
  name: string;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-5 h-5 text-[10px]',
  sm: 'w-7 h-7 text-xs',
  md: 'w-9 h-9 text-sm',
  lg: 'w-11 h-11 text-base',
  xl: 'w-24 h-24 text-3xl',
};

export function UserAvatar({name, avatarUrl, size = 'md', className = ''}: UserAvatarProps) {
  const [dataSaverEnabled] = useDataSaver();
  const effectiveUrl = avatarUrl ? optimizeMediaUrl(avatarUrl, dataSaverEnabled) : null;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [effectiveUrl]);

  const initial = name.trim().charAt(0).toUpperCase() || '?';
  const showImage = Boolean(effectiveUrl && !imgFailed);

  return (
    <div
      className={`relative rounded-full overflow-hidden shrink-0 flex items-center justify-center bg-neutral-800 border border-neutral-700/80 text-white font-semibold select-none ${SIZE_CLASSES[size]} ${className}`}
    >
      {showImage ? (
        <img
          src={effectiveUrl ?? undefined}
          alt={name}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{initial}</span>
      )}
    </div>
  );
}
