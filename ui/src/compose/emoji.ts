export type Emoji = { char: string; names: string[] }

const NAMED = `
😀 grinning
😃 smiley
😄 smile happy
😁 grin
😆 laughing
😅 sweat_smile
🤣 rofl
😂 joy tears
🙂 slightly_smiling_face
🙃 upside_down_face
😉 wink
😊 blush
😇 innocent angel
🥰 smiling_face_with_three_hearts love
😍 heart_eyes
🤩 star_struck
😘 kissing_heart kiss
😋 yum
😛 stuck_out_tongue
😜 stuck_out_tongue_winking_eye
🤪 zany_face crazy
🤗 hugs hugging
🤭 hand_over_mouth
🤫 shushing_face quiet
🤔 thinking
🤐 zipper_mouth_face
🤨 raised_eyebrow
😐 neutral_face
😑 expressionless
😶 no_mouth
😏 smirk
😒 unamused
🙄 roll_eyes eyeroll
😬 grimacing
😌 relieved
😔 pensive
😪 sleepy
😴 sleeping
😷 mask
🤒 face_with_thermometer sick
🤕 face_with_head_bandage hurt
🤢 nauseated_face
🤮 vomiting_face
🤧 sneezing_face
🥵 hot_face
🥶 cold_face
🥴 woozy_face
😵 dizzy_face
🤯 exploding_head mind_blown
🤠 cowboy_hat_face
🥳 partying_face party
😎 sunglasses cool
🤓 nerd_face
🧐 monocle_face
😕 confused
😟 worried
🙁 slightly_frowning_face
😮 open_mouth
😯 hushed
😲 astonished
😳 flushed
🥺 pleading_face
😦 frowning
😧 anguished
😨 fearful
😰 cold_sweat
😥 disappointed_relieved
😢 cry
😭 sob
😱 scream
😖 confounded
😣 persevere
😞 disappointed
😓 sweat
😩 weary
😫 tired_face
🥱 yawning_face
😤 triumph
😡 rage pout
😠 angry
🤬 cursing_face
😈 smiling_imp
💀 skull
💩 poop hankey
🤡 clown_face
👻 ghost
👽 alien
🤖 robot
🙈 see_no_evil
🙉 hear_no_evil
🙊 speak_no_evil
❤️ heart red_heart
🧡 orange_heart
💛 yellow_heart
💚 green_heart
💙 blue_heart
💜 purple_heart
🖤 black_heart
🤍 white_heart
💔 broken_heart
💕 two_hearts
💖 sparkling_heart
💯 100 hundred
💥 boom collision
💫 dizzy
💦 sweat_drops
💤 zzz
✨ sparkles
⭐ star
🌟 star2 glowing_star
🔥 fire
⚡ zap lightning
🎉 tada party_popper
🎊 confetti_ball
🎈 balloon
🎁 gift present
🏆 trophy
🥇 1st_place_medal gold
🎯 dart target
💡 bulb idea
📌 pushpin pin
📎 paperclip
🔗 link
🔒 lock
🔑 key
🔔 bell
📣 mega megaphone
💬 speech_balloon
👀 eyes
✅ white_check_mark check done
☑️ ballot_box_with_check
✔️ heavy_check_mark
❌ x cross
❗ exclamation
❓ question
⚠️ warning
🚫 no_entry_sign
⛔ no_entry
🚀 rocket
⏰ alarm_clock
⏳ hourglass_flowing_sand
📅 date
📆 calendar
📝 memo note
✏️ pencil2 pencil
📄 page_facing_up document
📁 file_folder folder
📊 bar_chart
📈 chart_with_upwards_trend
📉 chart_with_downwards_trend
📧 email e-mail
✉️ envelope mail
📨 incoming_envelope
📞 telephone_receiver phone call
📱 iphone mobile
💻 computer laptop
🖥️ desktop_computer
⌨️ keyboard
🖨️ printer
🔍 mag search
🛠️ hammer_and_wrench tools
🔧 wrench
⚙️ gear settings
🐛 bug
💰 moneybag money
💸 money_with_wings
💳 credit_card
🛒 shopping_cart
📦 package
🏠 house home
🏢 office
🏥 hospital
🏫 school
✈️ airplane flight
🚗 car
🚆 train2 train
🚌 bus
🚲 bike bicycle
🌍 earth_africa world globe
🗺️ world_map map
📍 round_pushpin location
👍 +1 thumbsup like
👎 -1 thumbsdown
👌 ok_hand
✌️ v victory peace
🤞 crossed_fingers
🤟 love_you_gesture
🤘 metal
🤙 call_me_hand
👈 point_left
👉 point_right
👆 point_up_2
👇 point_down
☝️ point_up
✋ hand raised_hand
👋 wave hello bye
👏 clap applause
🙌 raised_hands
🙏 pray thanks please
🤝 handshake
💪 muscle strong
✍️ writing_hand
🤦 facepalm
🤷 shrug
🙋 raising_hand
🙅 no_good
🙆 ok_person
🧑‍💻 technologist developer
👶 baby
👪 family
☀️ sunny sun
🌤️ sun_behind_small_cloud
⛅ partly_sunny
☁️ cloud
🌧️ cloud_with_rain rain
⛈️ cloud_with_lightning_and_rain storm
❄️ snowflake snow
☃️ snowman
🌈 rainbow
🌙 crescent_moon moon
🌊 ocean
🌱 seedling
🌲 evergreen_tree tree
🌳 deciduous_tree
🌴 palm_tree
🌵 cactus
🌷 tulip
🌹 rose
🌸 cherry_blossom
🌻 sunflower
🍀 four_leaf_clover luck
🍂 fallen_leaf
🐶 dog
🐱 cat
🐭 mouse
🐰 rabbit
🦊 fox_face
🐻 bear
🐼 panda_face
🐨 koala
🐯 tiger
🦁 lion
🐮 cow
🐷 pig
🐸 frog
🐵 monkey_face
🐔 chicken
🐧 penguin
🐦 bird
🦆 duck
🦉 owl
🐴 horse
🦄 unicorn
🐝 bee honeybee
🦋 butterfly
🐢 turtle
🐍 snake
🐙 octopus
🐟 fish
🐬 dolphin
🐳 whale
🍎 apple
🍌 banana
🍓 strawberry
🍋 lemon
🍉 watermelon
🍇 grapes
🥑 avocado
🍅 tomato
🥕 carrot
🌽 corn
🍞 bread
🥐 croissant
🧀 cheese
🥚 egg
🍳 fried_egg cooking
🥓 bacon
🍔 hamburger burger
🍟 fries
🍕 pizza
🌭 hotdog
🌮 taco
🌯 burrito
🥗 green_salad salad
🍝 spaghetti pasta
🍜 ramen noodles
🍣 sushi
🍦 icecream
🍩 doughnut donut
🍪 cookie
🎂 birthday cake
🍰 cake_slice
🍫 chocolate_bar
🍬 candy
☕ coffee
🍵 tea
🍺 beer
🍻 beers cheers
🥂 clinking_glasses
🍷 wine_glass
🍸 cocktail
🍾 champagne
🥤 cup_with_straw
⚽ soccer football
🏀 basketball
🏈 american_football
🎾 tennis
🏃 runner running
🚴 bicyclist cycling
🏊 swimmer swimming
⛷️ skier
🎿 ski
🎮 video_game game
🎲 game_die dice
🎵 musical_note music
🎶 notes
🎤 microphone
🎧 headphones
🎸 guitar
🎬 clapper movie
📷 camera
🎨 art palette
📚 books
📖 book open_book
🎓 mortar_board graduation
💼 briefcase
👔 necktie
👑 crown
💍 ring
💎 gem diamond
🎄 christmas_tree
🎅 santa
🎃 jack_o_lantern pumpkin halloween
🕯️ candle
⏱️ stopwatch
🔋 battery
🔌 electric_plug
🧹 broom
🗑️ wastebasket trash
♻️ recycle
🆗 ok
🆕 new
🔝 top
➡️ arrow_right
⬅️ arrow_left
⬆️ arrow_up
⬇️ arrow_down
🔄 arrows_counterclockwise refresh
➕ heavy_plus_sign plus
➖ heavy_minus_sign minus
🇩🇪 de germany
🇺🇸 us usa
🇬🇧 gb uk
🇫🇷 fr france
🇪🇸 es spain
🇮🇹 it italy
🇨🇭 ch switzerland
🇦🇹 at austria
🇪🇺 eu european_union
`

const EMOJI: Emoji[] = NAMED.trim()
  .split('\n')
  .map((line) => line.split(' '))
  .map(([char, ...names]) => ({ char, names }))

export function emojiNamed(typed: string, most: number): Emoji[] {
  const wanted = typed.toLowerCase()
  const withName = (fits: (name: string) => boolean) => EMOJI.filter(({ names }) => names.some(fits))
  const bestFirst = [...withName((name) => name === wanted), ...withName((name) => name.startsWith(wanted)), ...withName((name) => name.includes(wanted))]
  return [...new Set(bestFirst)].slice(0, most)
}
