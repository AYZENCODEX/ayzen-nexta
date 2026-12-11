import { Link } from 'react-router-dom';

export default function Forbidden() {
  return (
    <div className="min-h-screen grid place-items-center text-center">
      <div>
        <p className="text-5xl font-bold text-slate-300">403</p>
        <p className="mt-2 text-slate-700">You do not have access to this page</p>
        <Link to="/" className="mt-4 inline-block text-sm font-medium text-indigo-600 hover:underline">Go home</Link>
      </div>
    </div>
  );
}
