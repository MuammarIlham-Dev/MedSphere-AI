import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <h1 className="text-6xl font-bold text-brand-600">404</h1>
      <p className="text-slate-500">This page doesn't exist in the MedSphere network.</p>
      <Link to="/app" className="inline-flex h-10 items-center justify-center rounded-xl bg-brand-600 px-4 text-sm font-medium text-white shadow-lift transition-colors hover:bg-brand-700">
        Back to dashboard
      </Link>
    </div>
  );
}