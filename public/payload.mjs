const title = 'Plateau Detective • Next session';

export function buildMockBody(items, lifts) {
  return {
    routine: {
      title,
      exercises: items.map((item) => ({
        demo_lift: lifts.find((l) => l.id === item.lift).name,
        sets: Array.from({ length: item.sets }, () => ({ weight_kg: item.weight, reps: item.reps })),
      })),
    },
  };
}

// Both the local preview and the server reconstruct the same approved subset.
export function buildBody(items) {
  return {
    routine: {
      title,
      folder_id: null,
      notes: '',
      exercises: items.map((item) => ({
        exercise_template_id: item.lift,
        superset_id: null,
        rest_seconds: null,
        sets: Array.from({ length: item.sets }, () => ({
          type: 'normal',
          weight_kg: item.weight,
          reps: item.reps,
          distance_meters: null,
          duration_seconds: null,
          custom_metric: null,
          rep_range: null,
        })),
      })),
    },
  };
}
