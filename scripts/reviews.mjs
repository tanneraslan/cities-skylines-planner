import {readReviews} from '../src/reviews.mjs'
const list=readReviews()
console.log('Valid local reviews:',list.length,'across',new Set(list.map(r=>r.packageId)).size,'packages.')
