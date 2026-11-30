import React from 'react';
import { Check, X } from 'lucide-react';

export interface PasswordEvaluation {
  score: number;
  maxScore: number;
  isValid: boolean;
  label: string;
  barColor: string;
  textColor: string;
  checks: {
    minLength: boolean;
    hasUppercase: boolean;
    hasNumber: boolean;
    hasSymbol: boolean;
  };
}

export function evaluatePasswordStrength(password: string): PasswordEvaluation {
  const checks = {
    minLength: password.length >= 10,
    hasUppercase: /[A-Z]/.test(password),
    hasNumber: /[0-9]/.test(password),
    hasSymbol: /[^A-Za-z0-9]/.test(password),
  };

  const score =
    (checks.minLength ? 1 : 0) +
    (checks.hasUppercase ? 1 : 0) +
    (checks.hasNumber ? 1 : 0) +
    (checks.hasSymbol ? 1 : 0);

  const isValid =
    checks.minLength && checks.hasUppercase && checks.hasNumber && checks.hasSymbol;

  let label = 'Muy débil';
  let barColor = 'bg-red-500';
  let textColor = 'text-red-400';

  if (score === 2) {
    label = 'Insuficiente';
    barColor = 'bg-amber-500';
    textColor = 'text-amber-400';
  } else if (score === 3) {
    label = 'Casi lista';
    barColor = 'bg-blue-500';
    textColor = 'text-blue-400';
  } else if (score === 4) {
    label = 'Segura';
    barColor = 'bg-emerald-500';
    textColor = 'text-emerald-400';
  }

  return {
    score,
    maxScore: 4,
    isValid,
    label,
    barColor,
    textColor,
    checks,
  };
}

export function PasswordStrengthIndicator({
  passwordStr,
  className = '',
}: {
  passwordStr: string;
  className?: string;
}) {
  const evaluation = evaluatePasswordStrength(passwordStr);

  if (!passwordStr) {
    return null;
  }

  const requirements = [
    { ok: evaluation.checks.minLength, text: 'Mínimo 10 caracteres' },
    { ok: evaluation.checks.hasUppercase, text: 'Al menos una letra mayúscula (A-Z)' },
    { ok: evaluation.checks.hasNumber, text: 'Al menos un número (0-9)' },
    { ok: evaluation.checks.hasSymbol, text: 'Al menos un símbolo especial (!@#$%...)' },
  ];

  return (
    <div className={`space-y-2.5 ${className}`}>
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-400">Fortaleza de contraseña</span>
        <span className={`font-semibold ${evaluation.textColor}`}>{evaluation.label}</span>
      </div>

      <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
        <div
          className={`h-full transition-all duration-200 ${evaluation.barColor}`}
          style={{ width: `${(Math.max(1, evaluation.score) / evaluation.maxScore) * 100}%` }}
        />
      </div>

      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-xs">
        {requirements.map((item) => (
          <li
            key={item.text}
            className={`flex items-center gap-1.5 ${
              item.ok ? 'text-emerald-400' : 'text-slate-400'
            }`}
          >
            {item.ok ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <X className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
