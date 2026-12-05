import { useEffect, useState } from 'react';
import { STANDALONE, api } from './api.js';
import { designationList } from '../../shared/designations.js';

/**
 * The one designation list every form picks from (v2.57.52). Read from the
 * server, where the office keeps it; the single file has no list of its own,
 * so it offers what is on the records, each spelt right. `reload` is bumped
 * after the list changes so every box offers the new one.
 */
export function useDesignations(employees = [], reload = 0) {
  const [list, setList] = useState(() => designationList(null, employees));
  useEffect(() => {
    if (STANDALONE) {
      setList(designationList(null, employees));
      return undefined;
    }
    let gone = false;
    api
      .get('/employees/designations')
      .then((d) => !gone && setList(d.list || []))
      .catch(() => !gone && setList(designationList(null, employees)));
    return () => {
      gone = true;
    };
    // The records only matter for the fallback; the server list is the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);
  return list;
}
