/** Suggested icons, by theme, each with words to search by. Any emoji can still be typed. */
export interface EmojiTheme {
	name: string;
	emojis: [emoji: string, words: string][];
}

export const EMOJI_THEMES: EmojiTheme[] = [
	{
		name: 'Money',
		emojis: [
			['💰', 'money bag savings'],
			['💵', 'cash dollar bill income pay'],
			['💳', 'card credit debit'],
			['🏦', 'bank'],
			['💸', 'money fees spending'],
			['🪙', 'coin'],
			['📈', 'investments growth stocks'],
			['📉', 'loss debt'],
			['🧾', 'receipt bill tax'],
			['🏧', 'atm cash'],
			['💼', 'work business job'],
			['🐷', 'piggy savings'],
			['🏛️', 'government tax'],
			['🤝', 'shared split partner']
		]
	},
	{
		name: 'Home',
		emojis: [
			['🏠', 'home house rent'],
			['🏡', 'home house mortgage'],
			['🏢', 'apartment strata condo building'],
			['🛋️', 'sofa couch furniture'],
			['🛏️', 'bed bedroom'],
			['🧹', 'cleaning'],
			['🧺', 'laundry basket essentials'],
			['🪴', 'plant garden'],
			['🔨', 'hammer repair renovation'],
			['🛠️', 'tools repair maintenance'],
			['🔧', 'wrench repair'],
			['🎨', 'paint painting art'],
			['🧱', 'bricks construction contractor'],
			['💡', 'electricity hydro power light'],
			['🔥', 'gas heat fire'],
			['💧', 'water utilities'],
			['📶', 'internet wifi'],
			['📺', 'tv television cable'],
			['🛡️', 'insurance protection'],
			['🗑️', 'garbage waste']
		]
	},
	{
		name: 'Food',
		emojis: [
			['🛒', 'groceries shopping cart'],
			['🍎', 'fruit groceries'],
			['🥦', 'vegetables groceries'],
			['🍞', 'bread bakery'],
			['🥩', 'meat butcher'],
			['🍽️', 'dining restaurant eating out'],
			['🍕', 'pizza takeout'],
			['🍔', 'burger fast food'],
			['🍣', 'sushi'],
			['🍜', 'noodles ramen'],
			['🥡', 'takeout delivery'],
			['☕', 'coffee cafe'],
			['🍺', 'beer bar'],
			['🍷', 'wine'],
			['🥃', 'liquor drinks alcohol'],
			['🍿', 'snacks movies entertainment'],
			['🧁', 'treats dessert']
		]
	},
	{
		name: 'Getting around',
		emojis: [
			['🚗', 'car auto'],
			['⛽', 'gas fuel petrol'],
			['🚇', 'transit subway skytrain transportation'],
			['🚌', 'bus transit'],
			['🚕', 'taxi uber ride'],
			['🚲', 'bike bicycle'],
			['🛴', 'scooter'],
			['✈️', 'flight travel plane'],
			['🅿️', 'parking'],
			['🛞', 'tires car maintenance'],
			['🔋', 'charging ev electric'],
			['🚢', 'ferry boat']
		]
	},
	{
		name: 'Health and self',
		emojis: [
			['💊', 'pharmacy medicine'],
			['🩺', 'doctor medical health'],
			['🦷', 'dentist teeth dental'],
			['👓', 'glasses optometrist eyes'],
			['💆', 'massage spa personal care'],
			['💇', 'haircut hair'],
			['🧘', 'yoga wellness personal'],
			['💪', 'fitness gym'],
			['🏋️', 'gym weights fitness'],
			['🏥', 'hospital'],
			['🧴', 'toiletries personal care'],
			['🧠', 'therapy counselling']
		]
	},
	{
		name: 'Bills and subscriptions',
		emojis: [
			['📱', 'phone mobile cell'],
			['💻', 'computer laptop software'],
			['🔁', 'subscriptions recurring'],
			['📦', 'amazon delivery parcel'],
			['📰', 'news newspaper'],
			['🎵', 'music spotify'],
			['🎬', 'movies streaming netflix'],
			['☁️', 'cloud storage'],
			['📄', 'bill document'],
			['🌐', 'website domain hosting'],
			['🔐', 'security password'],
			['🗓️', 'calendar annual yearly']
		]
	},
	{
		name: 'Fun',
		emojis: [
			['🎁', 'gifts presents'],
			['🎉', 'party celebration'],
			['🎮', 'games gaming'],
			['🎟️', 'tickets events concerts'],
			['🎭', 'theatre entertainment'],
			['📚', 'books reading education'],
			['🏖️', 'vacation beach holiday'],
			['⛷️', 'ski skiing'],
			['🏕️', 'camping outdoors'],
			['⚽', 'sports soccer'],
			['🎣', 'fishing hobby'],
			['🧩', 'hobbies puzzles'],
			['🎸', 'music instrument'],
			['📷', 'camera photography']
		]
	},
	{
		name: 'People and life',
		emojis: [
			['👶', 'baby kids'],
			['🧒', 'kids children'],
			['🎓', 'school education tuition'],
			['🐶', 'dog pet'],
			['🐱', 'cat pet'],
			['🐾', 'pets vet'],
			['💍', 'wedding ring'],
			['💒', 'wedding'],
			['👔', 'clothing work professional'],
			['👗', 'clothing'],
			['👟', 'shoes'],
			['🛍️', 'shopping retail'],
			['🙏', 'charity donations'],
			['👨‍💼', 'professional services accountant lawyer']
		]
	},
	{
		name: 'Other',
		emojis: [
			['⭐', 'star important'],
			['❤️', 'love'],
			['📌', 'pin'],
			['⚠️', 'warning emergency'],
			['🛟', 'emergency fund buffer'],
			['🧰', 'toolbox misc'],
			['🗂️', 'misc other'],
			['🌱', 'growth new'],
			['♻️', 'recycle'],
			['🤹', 'other misc juggling'],
			['❓', 'other unknown']
		]
	}
];

/** Looks like an emoji (a picture, not letters). */
export const isEmoji = (text: string) => /\p{Extended_Pictographic}/u.test(text);
