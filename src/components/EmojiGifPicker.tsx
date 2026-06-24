import { useState, useEffect } from 'react';
import { Search, Loader2, Smile, Film, X } from 'lucide-react';

interface EmojiGifPickerProps {
  onSelectEmoji: (emoji: string) => void;
  onSelectGif: (gifUrl: string) => void;
  onClose: () => void;
}

const emojiCategories = [
  {
    title: 'Smileys & Emotion',
    emojis: ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰', '😘', '😗', '😋', '😛', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🥸', '🤩', '🥳', '😏', '😒', '😞', '😔', '😟', '😕', '🙁', '☹️', '😣', '😖', '😫', '😩', '🥺', '😢', '😭', '😤', '😠', '😡', '🤬', '🤯', '😳', '🥵', '🥶', '😱', '😨', '😰', '😥', '😓', '🤗', '🤔', '🫣', '🤭', '🤫', '🫠', '🤖', '👾', '👽', '☠️', '💩', '🤡']
  },
  {
    title: 'Gestures & Body',
    emojis: ['👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏', '✌️', '🤞', '🫰', '🤟', '🤘', '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️', '👍', '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '👐', '🤲', '🤝', '🙏', '✍️', '💅', '🤳', '💪', '🧠', '🫀', '🫁', '🦷', '🦴', '👀', '👁️', '👅', '👄', '💋', '🩸']
  },
  {
    title: 'Hearts & Symbols',
    emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❤️‍🔥', '❤️‍🩹', '💖', '💗', '💓', '💞', '💕', '💟', '❣️', '✨', '🌟', '⭐', '💫', '🔥', '💥', '💯', '💭', '💬', '💤', '🗣️', '🔇', '🔔', '📣', '📢', '🔮', '🧿', '💮', '💮']
  },
  {
    title: 'Animals & Nature',
    emojis: ['🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🦆', '🦅', '🦉', '🦇', '🐺', '🐝', '🐛', '🦋', '🐌', '🐞', '🐜', '🐢', '🐍', '🐙', '🦑', '🦞', '🦀', '🐡', '🐠', '🐬', '🐳', '🦈', '🐊', '🐅', '🐆', '🦍', 'Elephant', '🐫', '🦒', '🦘', '🐃', '🐄', '🐎', '🐖', '🐏', '🐑', '🐐', '🦌', '🕊️', '🐇', '🦦', '🦥', '🦔', '🌲', '🌳', '🌴', '🌵', '🌾', '🌿', '🍀', '🍁', '🍂', '🍃', '🌸', '🌹', '🌺', '🌻', '🌼', '🌷', '🌱', '🪴', '🌲']
  },
  {
    title: 'Food & Drink',
    emojis: ['🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝', 'Tomato', 'Eggplant', 'Avocado', 'Broccoli', 'Peanut', 'Bread', 'Croissant', 'Cheese', 'Meat', 'Bacon', 'Burger', 'Fries', 'Pizza', 'Hotdog', 'Sandwich', 'Taco', 'Popcorn', 'Sushi', 'Cookie', 'Cake', 'Cupcake', 'Chocolate', 'Candy', 'Lollipop', 'Beer', 'Beer Mug', 'Wine', 'Cocktail', 'Soda', 'Coffee', 'Tea', 'Water']
  }
];

const curatedGifs = [
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/adventure-time-finn-magic-happy.gif',
    keywords: ['happy', 'lol', 'dance', 'excited', 'finn', 'joy', 'celebrate', 'adventure time'],
    title: 'Happy Finn'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/adventure-time-lemon-hope-rain-sad.gif',
    keywords: ['sad', 'cry', 'emotional', 'rain', 'tears', 'alone', 'lemonhope'],
    title: 'Sad Lemonhope'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/twin-peaks-dale-cooper-thumbs-up-yes.gif',
    keywords: ['agree', 'yes', 'nod', 'thumbs up', 'cooper', 'cool', 'indeed'],
    title: 'Cooper Thumbs Up'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/adventure-time-flirting-eyebrows.gif',
    keywords: ['hello', 'wave', 'hi', 'wink', 'flirting', 'greeting', 'eyebrows'],
    title: 'Flirting BMO'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/theoffice-michael-nonono.gif',
    keywords: ['no', 'shake head', 'angry', 'no way', 'disagree', 'stop', 'michael scott', 'the office'],
    title: 'Michael Scott No'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/lizard-laughing-loop.gif',
    keywords: ['lol', 'laugh', 'funny', 'haha', 'lizard', 'humor'],
    title: 'Laughing Lizard'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/up-couple-kissing-smile-happy-love.gif',
    keywords: ['love', 'heart', 'hug', 'cute', 'sweet', 'kiss', 'up movie'],
    title: 'Up Movie Love'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/parks-and-rec-ron-swanson-happy-dance-tiny-hat.gif',
    keywords: ['excited', 'dance', 'party', 'celebrate', 'ron swanson', 'happy', 'parks and rec'],
    title: 'Ron Swanson Dance'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/parks-and-rec-andy-shock-happy.gif',
    keywords: ['shocked', 'surprised', 'gasp', 'what', 'omg', 'wow', 'andy dwyer'],
    title: 'Andy Dwyer Shock'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/adventure-time-bmo-skeptical-blink-really.gif',
    keywords: ['facepalm', 'fail', 'disappointed', 'skeptical', 'really', 'bmo', 'adventure time'],
    title: 'Skeptical BMO'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/Neil-DeGrasse-Tyson-Science-amazing.gif',
    keywords: ['thank you', 'amazing', 'science', 'astronomy', 'appreciate'],
    title: 'Science Amazing'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/himym-barney-excited-clap-confetti.gif',
    keywords: ['applause', 'clap', 'bravo', 'congrats', 'well done', 'barney', 'excited'],
    title: 'Barney Clap'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/adventure-time-lemon-grab-bye-goodbye-go-away-dont-follow.gif',
    keywords: ['bye', 'goodbye', 'wave', 'later', 'see ya', 'lemongrab'],
    title: 'Lemongrab Bye'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/jlaw-ok-thumbsup.gif',
    keywords: ['ok', 'thumbs up', 'agree', 'jennifer lawrence', 'thumbsup'],
    title: 'Jlaw Thumbs Up'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/minion-no.gif',
    keywords: ['no', 'disagree', 'shake head', 'minion', 'nope'],
    title: 'Minion No'
  },
  {
    url: 'https://raw.githubusercontent.com/milsyobtaf/gifs/primary/octopus-nope-nope.gif',
    keywords: ['nope', 'retreat', 'no way', 'octopus', 'go away'],
    title: 'Octopus Nope'
  }
];


export function EmojiGifPicker({ onSelectEmoji, onSelectGif, onClose }: EmojiGifPickerProps) {
  const [activeTab, setActiveTab] = useState<'emoji' | 'gif'>('emoji');
  const [searchQuery, setSearchQuery] = useState('');
  const [gifResults, setGifResults] = useState<any[]>(curatedGifs);
  const [loadingGifs, setLoadingGifs] = useState(false);

  // Handle GIF Search
  useEffect(() => {
    if (activeTab !== 'gif') return;

    if (searchQuery.trim() === '') {
      setGifResults(curatedGifs);
      return;
    }

    const timer = setTimeout(async () => {
      setLoadingGifs(true);
      try {
        // Try public Giphy Search API
        const response = await fetch(
          `https://api.giphy.com/v1/gifs/search?api_key=dc6zaTOxFJmzC&q=${encodeURIComponent(searchQuery)}&limit=16`
        );
        const resJson = await response.json();
        if (resJson.data && resJson.data.length > 0) {
          const formatted = resJson.data.map((gif: any) => ({
            url: gif.images.fixed_height.url || gif.images.original.url,
            title: gif.title
          }));
          setGifResults(formatted);
        } else {
          // Fallback to local curated search filtering
          filterLocalGifs(searchQuery);
        }
      } catch (err) {
        console.warn("Giphy API fetch failed, falling back to local database search:", err);
        filterLocalGifs(searchQuery);
      } finally {
        setLoadingGifs(false);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [searchQuery, activeTab]);

  const filterLocalGifs = (query: string) => {
    const q = query.toLowerCase();
    const filtered = curatedGifs.filter(gif => 
      gif.title.toLowerCase().includes(q) || 
      gif.keywords.some(kw => kw.includes(q))
    );
    setGifResults(filtered);
  };

  return (
    <div className="emoji-gif-picker">
      {/* Picker Header Tabs */}
      <div className="picker-tabs">
        <button 
          className={`picker-tab-btn ${activeTab === 'emoji' ? 'active' : ''}`}
          onClick={() => setActiveTab('emoji')}
        >
          <Smile size={16} />
          <span>Emojis</span>
        </button>
        <button 
          className={`picker-tab-btn ${activeTab === 'gif' ? 'active' : ''}`}
          onClick={() => setActiveTab('gif')}
        >
          <Film size={16} />
          <span>GIFs</span>
        </button>
        <button className="picker-close-btn" onClick={onClose} title="Close Picker">
          <X size={14} />
        </button>
      </div>

      {/* Tab Content 1: Emojis */}
      {activeTab === 'emoji' && (
        <div className="picker-scroll-content emoji-tab-content">
          {emojiCategories.map(category => (
            <div key={category.title} className="emoji-category-section">
              <h4 className="emoji-category-title">{category.title}</h4>
              <div className="emoji-grid">
                {category.emojis.map(emoji => (
                  <button 
                    key={emoji} 
                    className="emoji-select-btn"
                    onClick={() => onSelectEmoji(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab Content 2: GIFs */}
      {activeTab === 'gif' && (
        <div className="gif-tab-content" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <div className="gif-search-container">
            <Search size={14} className="gif-search-icon" />
            <input 
              type="text" 
              className="gif-search-input"
              placeholder="Search GIPHY..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="picker-scroll-content gif-grid-container" style={{ flexGrow: 1 }}>
            {loadingGifs ? (
              <div className="gif-loading">
                <Loader2 size={20} className="animate-spin" />
                <span>Searching GIPHY...</span>
              </div>
            ) : gifResults.length === 0 ? (
              <div className="gif-empty">No matching GIFs found.</div>
            ) : (
              <div className="gif-grid">
                {gifResults.map((gif, index) => (
                  <div 
                    key={gif.url + index} 
                    className="gif-item"
                    onClick={() => onSelectGif(gif.url)}
                  >
                    <img src={gif.url} alt={gif.title || 'GIF'} className="gif-img" />
                  </div>
                ))}
              </div>
            )}
            <div className="giphy-attribution">Powered By GIPHY</div>
          </div>
        </div>
      )}
    </div>
  );
}
