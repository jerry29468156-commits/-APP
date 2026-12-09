import React from 'react';

interface CategorySelectorProps {
  value: string;
  onChange: (nextValue: string) => void;
  existingCategories: string[];
  placeholder?: string;
  compact?: boolean;
}

export const CategorySelector: React.FC<CategorySelectorProps> = ({
  value,
  onChange,
  existingCategories,
  placeholder = '選擇下方已有分類或輸入新分類',
  compact = false,
}) => {
  const normalizedValue = value.trim();

  return (
    <div className="space-y-1.5 min-w-0 max-w-full">
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-slate-900 focus:border-slate-900 focus:outline-none ${
          compact ? 'min-h-[40px] text-xs' : 'min-h-[44px] text-sm'
        }`}
      />
      {existingCategories.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[11px] text-slate-500 shrink-0">已有分類：</span>
          {existingCategories.map((cat) => {
            const active = normalizedValue === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onChange(cat)}
                className={`min-h-[30px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
