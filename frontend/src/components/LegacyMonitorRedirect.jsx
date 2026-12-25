import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import api from '../lib/api';

export default function LegacyMonitorRedirect() {
  const { id } = useParams();
  const [target, setTarget] = useState(null);

  useEffect(() => {
    if (!id) return undefined;

    let active = true;
    api.get(`/api/v1/monitors/${encodeURIComponent(id)}`)
      .then((response) => {
        if (!active) return;
        const monitor = response.data?.data;
        if (monitor?.clientId) {
          setTarget(`/clients/${encodeURIComponent(monitor.clientId)}/monitors/${encodeURIComponent(monitor.id || id)}`);
        } else {
          setTarget('/clients');
        }
      })
      .catch(() => {
        if (active) setTarget('/clients');
      });

    return () => {
      active = false;
    };
  }, [id]);

  if (!id) {
    return <Navigate to="/clients" replace />;
  }

  if (!target) {
    return <div role="status">Redirecting…</div>;
  }

  return <Navigate to={target} replace />;
}
