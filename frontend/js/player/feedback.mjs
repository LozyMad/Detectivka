export function canReview(game) { return game.state === 'finished' && !!game.game_start_time && !!game.product_id && !game.is_test; }
